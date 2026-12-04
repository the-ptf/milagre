// eslint-disable-next-line import/no-unassigned-import -- Installs Array.prototype.toSorted before any other module runs.
import "./src/array-to-sorted";
import { AppRegistry } from "react-native";
import { installActivityAnswers } from "./src/live-activity-native";

AppRegistry.registerComponent("MilagreLiveActivityTask", () => () => null);
installActivityAnswers();
// eslint-disable-next-line import/first -- Register the background component before Router starts the main app.
import "expo-router/entry";
