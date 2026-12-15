import type { ComponentProps } from "react";
import { BabysitTray } from "./BabysitTray";
import { WorkSuggestionTray } from "./WorkSuggestionTray";

export function ComposerTrays(props: ComponentProps<typeof WorkSuggestionTray>) {
  return (
    <>
      <BabysitTray source={props.source} hidden={props.hidden} />
      <WorkSuggestionTray {...props} />
    </>
  );
}
