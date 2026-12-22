// Must load before @ferry/core: gives the crypto libraries a secure random source.
import "react-native-get-random-values";
import { registerRootComponent } from "expo";

import App from "./App";

registerRootComponent(App);
