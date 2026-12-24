package expo.modules.ferryble

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * Ferry's Bluetooth LE transport for Android.
 *
 * Every phone is both a GATT server (advertising the Ferry service) and a GATT client
 * (scanning for it). Each advertisement carries a random 4-byte tag; for any pair, only
 * the phone with the lower tag connects, so two phones share exactly one link.
 *
 *  - RX characteristic: clients write frames to the server.
 *  - TX characteristic: the server notifies frames to subscribed clients.
 *
 * The module only moves opaque frames. Encryption, signing and routing live in @ferry/core.
 */
@SuppressLint("MissingPermission")
class FerryBleModule : Module() {
  companion object {
    val SERVICE: UUID = UUID.fromString("6e4f5a10-3b1d-4c0e-9f7a-2a9d1f3c8b01")
    val RX: UUID = UUID.fromString("6e4f5a10-3b1d-4c0e-9f7a-2a9d1f3c8b02")
    val TX: UUID = UUID.fromString("6e4f5a10-3b1d-4c0e-9f7a-2a9d1f3c8b03")
    val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    const val WANT_MTU = 247
    const val DEFAULT_MTU = 23
    /** Frames waiting on one link before we refuse more. */
    const val MAX_QUEUE = 4000
    const val RETRY_MS = 40L
    /** About two seconds of a stack that refuses every write: give up on the link. */
    const val MAX_RETRIES = 50
  }

  private class Link(val id: String, val device: BluetoothDevice, val gatt: BluetoothGatt?) {
    @Volatile var mtu = DEFAULT_MTU
    @Volatile var busy = false
    @Volatile var ready = false
    var retries = 0
    val queue = ConcurrentLinkedQueue<ByteArray>()
  }

  private val links = ConcurrentHashMap<String, Link>()
  private val connecting = ConcurrentHashMap.newKeySet<String>()
  /** MTUs of phones connected to us. Negotiated before they subscribe, so before their Link exists. */
  private val serverMtus = ConcurrentHashMap<String, Int>()
  private val handler = Handler(Looper.getMainLooper())
  private var server: BluetoothGattServer? = null
  private var txChar: BluetoothGattCharacteristic? = null
  private var myTag: ByteArray = ByteArray(4)
  /** The app wants the mesh on. The radio may still be off. */
  private var wanted = false
  /** The radio is up: advertising, scanning and serving. */
  @Volatile private var running = false
  private var watching = false

  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  private val manager: BluetoothManager?
    get() = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager

  private val adapter: BluetoothAdapter?
    get() = manager?.adapter

  override fun definition() = ModuleDefinition {
    Name("FerryBle")

    Events("onLink", "onLinkLost", "onData", "onState")

    Function("isSupported") {
      // Don't ask for the advertiser here: it is null whenever Bluetooth is merely off.
      adapter != null && context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)
    }

    Function("isEnabled") { adapter?.isEnabled == true }

    /** tagHex: 8 hex chars, random per app launch. */
    Function("start") { tagHex: String ->
      start(tagHex)
    }

    Function("stop") { stop() }

    /** Queue one frame (base64) on a link. Returns false if the link is gone. */
    Function("send") { linkId: String, base64: String ->
      val link = links[linkId] ?: return@Function false
      if (link.queue.size >= MAX_QUEUE) return@Function false
      link.queue.add(Base64.decode(base64, Base64.NO_WRAP))
      pump(link)
      true
    }

    Function("links") {
      links.values.filter { it.ready }.map { mapOf("id" to it.id, "mtu" to it.mtu) }
    }

    OnDestroy { stop() }
  }

  /* ── Lifecycle ─────────────────────────────────────────────────────────── */

  private fun start(tagHex: String) {
    myTag = hexToBytes(tagHex.padEnd(8, '0').take(8))
    wanted = true
    watchBluetooth()
    if (adapter?.isEnabled == true) radioUp() else state("off", null)
  }

  private fun stop() {
    if (!wanted) return
    wanted = false
    if (watching) try { context.unregisterReceiver(bluetoothReceiver) } catch (_: Exception) {}
    watching = false
    radioDown()
    state("stopped", null)
  }

  /** Follow Bluetooth being switched off and on while the mesh is wanted. */
  private fun watchBluetooth() {
    if (watching) return
    context.registerReceiver(bluetoothReceiver, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED))
    watching = true
  }

  private val bluetoothReceiver = object : BroadcastReceiver() {
    override fun onReceive(c: Context?, intent: Intent?) {
      if (!wanted) return
      when (intent?.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
        BluetoothAdapter.STATE_ON -> radioUp()
        BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> if (running) {
          radioDown()
          state("off", null)
        }
      }
    }
  }

  private fun radioUp() {
    if (running) return
    // A phone that can't advertise is invisible to others, so it takes the lowest tag
    // and always makes the connection itself.
    val canAdvertise = adapter?.bluetoothLeAdvertiser != null
    if (!canAdvertise) myTag = ByteArray(4)
    running = true
    try {
      openServer()
      if (canAdvertise) advertise()
      scan()
      state("running", null)
    } catch (e: SecurityException) {
      radioDown()
      state("error", "Bluetooth permission is missing")
    }
  }

  private fun radioDown() {
    running = false
    handler.removeCallbacksAndMessages(null)
    try { adapter?.bluetoothLeScanner?.stopScan(scanCallback) } catch (_: Exception) {}
    try { adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback) } catch (_: Exception) {}
    for (l in links.values) {
      try { l.gatt?.close() } catch (_: Exception) {}
      drop(l.id)
    }
    connecting.clear()
    serverMtus.clear()
    try { server?.close() } catch (_: Exception) {}
    server = null
    txChar = null
  }

  /* ── GATT server: phones that connect to us ────────────────────────────── */

  private fun openServer() {
    val s = manager?.openGattServer(context, serverCallback) ?: return
    val service = BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY)
    val rx = BluetoothGattCharacteristic(
      RX,
      BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
      BluetoothGattCharacteristic.PERMISSION_WRITE
    )
    val tx = BluetoothGattCharacteristic(
      TX,
      BluetoothGattCharacteristic.PROPERTY_NOTIFY,
      BluetoothGattCharacteristic.PERMISSION_READ
    )
    tx.addDescriptor(
      BluetoothGattDescriptor(CCCD, BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE)
    )
    service.addCharacteristic(rx)
    service.addCharacteristic(tx)
    s.addService(service)
    server = s
    txChar = tx
  }

  private val serverCallback = object : BluetoothGattServerCallback() {
    override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
      if (newState != BluetoothProfile.STATE_DISCONNECTED) return
      serverMtus.remove(device.address)
      drop("s:${device.address}")
    }

    override fun onMtuChanged(device: BluetoothDevice, mtu: Int) {
      serverMtus[device.address] = mtu
      val link = links["s:${device.address}"] ?: return
      link.mtu = mtu
      if (link.ready) linkUp(link) // tell the app to resize its frames
    }

    override fun onDescriptorWriteRequest(
      device: BluetoothDevice, requestId: Int, descriptor: BluetoothGattDescriptor,
      preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?
    ) {
      if (responseNeeded) server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
      if (descriptor.uuid != CCCD || value == null) return
      val id = "s:${device.address}"
      if (value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)) {
        val link = links.getOrPut(id) { Link(id, device, null) }
        serverMtus[device.address]?.let { link.mtu = it }
        link.ready = true
        linkUp(link)
      } else {
        drop(id)
      }
    }

    override fun onCharacteristicWriteRequest(
      device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic,
      preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?
    ) {
      if (responseNeeded) server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
      if (characteristic.uuid == RX && value != null) data("s:${device.address}", value)
    }

    override fun onNotificationSent(device: BluetoothDevice, status: Int) {
      links["s:${device.address}"]?.let { it.busy = false; pump(it) }
    }
  }

  /* ── Advertising and scanning ──────────────────────────────────────────── */

  private fun advertise() {
    val adv = adapter?.bluetoothLeAdvertiser ?: return
    val settings = AdvertiseSettings.Builder()
      .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
      .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
      .setConnectable(true)
      .build()
    val data = AdvertiseData.Builder()
      .addServiceUuid(ParcelUuid(SERVICE))
      .addServiceData(ParcelUuid(SERVICE), myTag)
      .setIncludeDeviceName(false)
      .build()
    adv.startAdvertising(settings, data, advertiseCallback)
  }

  private val advertiseCallback = object : AdvertiseCallback() {
    override fun onStartFailure(errorCode: Int) = state("error", "Advertising failed ($errorCode)")
  }

  private fun scan() {
    val scanner = adapter?.bluetoothLeScanner ?: return
    val filters = listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE)).build())
    val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build()
    scanner.startScan(filters, settings, scanCallback)
  }

  private val scanCallback = object : ScanCallback() {
    override fun onScanResult(callbackType: Int, result: ScanResult) {
      if (!running) return
      val tag = result.scanRecord?.getServiceData(ParcelUuid(SERVICE)) ?: return
      if (compare(myTag, tag) >= 0) return // the lower tag connects; they will connect to us
      val address = result.device.address
      val id = "c:$address"
      if (links.containsKey(id) || !connecting.add(address)) return
      val gatt = result.device.connectGatt(context, false, clientCallback(id), BluetoothDevice.TRANSPORT_LE)
      if (gatt == null) connecting.remove(address)
    }

    override fun onScanFailed(errorCode: Int) = state("error", "Scanning failed ($errorCode)")
  }

  /* ── GATT client: phones we connect to ─────────────────────────────────── */

  private fun clientCallback(id: String) = object : BluetoothGattCallback() {
    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
      if (running && newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
        links[id] = Link(id, gatt.device, gatt)
        if (!gatt.requestMtu(WANT_MTU)) gatt.discoverServices()
      } else {
        connecting.remove(gatt.device.address)
        drop(id)
        gatt.close()
      }
    }

    override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
      if (status == BluetoothGatt.GATT_SUCCESS) links[id]?.mtu = mtu
      gatt.discoverServices()
    }

    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
      val tx = gatt.getService(SERVICE)?.getCharacteristic(TX)
      val cccd = tx?.getDescriptor(CCCD)
      if (status != BluetoothGatt.GATT_SUCCESS || tx == null || cccd == null) {
        gatt.disconnect()
        return
      }
      gatt.setCharacteristicNotification(tx, true)
      if (Build.VERSION.SDK_INT >= 33) {
        gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
      } else {
        @Suppress("DEPRECATION")
        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        @Suppress("DEPRECATION")
        gatt.writeDescriptor(cccd)
      }
    }

    override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
      val link = links[id] ?: return
      connecting.remove(gatt.device.address)
      if (status == BluetoothGatt.GATT_SUCCESS) {
        link.ready = true
        linkUp(link)
      } else gatt.disconnect()
    }

    @Deprecated("Deprecated in API 33")
    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
      @Suppress("DEPRECATION")
      if (characteristic.uuid == TX) characteristic.value?.let { data(id, it) }
    }

    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
      if (characteristic.uuid == TX) data(id, value)
    }

    override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
      links[id]?.let { it.busy = false; pump(it) }
    }
  }

  /* ── Sending: one GATT operation in flight per link ────────────────────── */

  private fun pump(link: Link) {
    synchronized(link) {
      if (link.busy || !link.ready) return
      // Frames are sized from the reported MTU; drop anything that can't fit.
      while (link.queue.peek().let { it != null && it.size > link.mtu - 3 }) link.queue.poll()
      val frame = link.queue.peek() ?: return
      link.busy = true
      if (if (link.gatt != null) clientWrite(link.gatt, frame) else serverNotify(link.device, frame)) {
        link.queue.poll()
        link.retries = 0
        return
      }
      // The stack is busy. Losing one frame loses the whole packet, so keep it and try again.
      if (++link.retries > MAX_RETRIES) return hangUp(link)
      handler.postDelayed({
        synchronized(link) { link.busy = false }
        pump(link)
      }, RETRY_MS)
    }
  }

  private fun hangUp(link: Link) {
    if (link.gatt != null) link.gatt.disconnect() else server?.cancelConnection(link.device)
  }

  private fun clientWrite(gatt: BluetoothGatt, frame: ByteArray): Boolean {
    val rx = gatt.getService(SERVICE)?.getCharacteristic(RX) ?: return false
    val type = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
    return if (Build.VERSION.SDK_INT >= 33) {
      gatt.writeCharacteristic(rx, frame, type) == BluetoothGatt.GATT_SUCCESS
    } else {
      @Suppress("DEPRECATION")
      rx.writeType = type
      @Suppress("DEPRECATION")
      rx.value = frame
      @Suppress("DEPRECATION")
      gatt.writeCharacteristic(rx)
    }
  }

  private fun serverNotify(device: BluetoothDevice, frame: ByteArray): Boolean {
    val s = server ?: return false
    val tx = txChar ?: return false
    return if (Build.VERSION.SDK_INT >= 33) {
      s.notifyCharacteristicChanged(device, tx, false, frame) == BluetoothGatt.GATT_SUCCESS
    } else {
      @Suppress("DEPRECATION")
      tx.value = frame
      @Suppress("DEPRECATION")
      s.notifyCharacteristicChanged(device, tx, false)
    }
  }

  /* ── Events ────────────────────────────────────────────────────────────── */

  private fun linkUp(link: Link) = sendEvent("onLink", mapOf("id" to link.id, "mtu" to link.mtu))

  private fun drop(id: String) {
    val link = links.remove(id) ?: return
    if (link.ready) sendEvent("onLinkLost", mapOf("id" to id))
  }

  private fun data(id: String, bytes: ByteArray) =
    sendEvent("onData", mapOf("id" to id, "data" to Base64.encodeToString(bytes, Base64.NO_WRAP)))

  private fun state(value: String, error: String?) = sendEvent("onState", mapOf("state" to value, "error" to error))

  /* ── Helpers ───────────────────────────────────────────────────────────── */

  private fun compare(a: ByteArray, b: ByteArray): Int {
    for (i in 0 until minOf(a.size, b.size)) {
      val d = (a[i].toInt() and 0xff) - (b[i].toInt() and 0xff)
      if (d != 0) return d
    }
    return a.size - b.size
  }

  private fun hexToBytes(hex: String): ByteArray =
    ByteArray(hex.length / 2) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
}
