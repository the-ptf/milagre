import { PillButton } from "./pill-button";

/**
 * @deprecated Use `PillButton`. The old native (@expo/ui) Button's props, drawn as a regular PillButton: filled is
 * primary, `secondary` is secondary. Kept until its call sites move.
 */
export function Button({
  title,
  onPress,
  disabled = false,
  secondary = false,
  loading = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  loading?: boolean;
}) {
  return <PillButton title={title} onPress={onPress} disabled={disabled} loading={loading} variant={secondary ? "secondary" : "primary"} />;
}
