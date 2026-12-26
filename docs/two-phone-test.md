# Two-phone test

Real Bluetooth can't be tested automatically, so run this on two Android phones before a release.
Ideally one is on Android 12 or newer and one on 11 or older. Install the same build on both.

## Connecting
- [ ] Android 12+: the app asks for Nearby devices, and not for location
- [ ] Android 11 or older: the app asks for location, and still connects once allowed (Location must be switched on)
- [ ] Both phones show "1 phone in range" within a minute

## Chat
- [ ] A room message from A shows on B, **and** one from B shows on A (v0.1.0 could be one-way)
- [ ] Private messages work both ways and turn to "delivered"
- [ ] With B's Bluetooth off, a private message from A says "waiting", then "delivered" once B is back
- [ ] Turning Bluetooth off and on again reconnects without restarting the app
- [ ] Turning the mesh off and on in Me reconnects

## Contacts
- [ ] Each phone scans the other's code from People > Add contact, and both show "Verified"
- [ ] Contacts are still there after closing and reopening the app

## Files
- [ ] A 50 KB file sends by QR in airplane mode and opens on the other phone
- [ ] The screen stays awake during the transfer, and the file picker doesn't reopen

## Screen
- [ ] The keyboard doesn't cover the message box
- [ ] The back button closes a chat instead of the app

## Compatibility
- [ ] This build can chat with a phone still on v0.1.0 (messages from it may be one-way)
