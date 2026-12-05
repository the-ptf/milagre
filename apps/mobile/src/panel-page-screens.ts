import ActivitySheet from "./app/activity";
import FilePreview from "./app/file-preview";
import DiagramScreen from "./app/diagram-sheet";

export const PANEL_SCREENS = {
  get "/activity"() {
    return ActivitySheet;
  },
  get "/file-preview"() {
    return FilePreview;
  },
  get "/diagram-sheet"() {
    return DiagramScreen;
  },
};
