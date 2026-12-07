import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon, CheckListIcon, CommandLineIcon, PlusSignIcon, ViewIcon } from "./icon-data";
import { BRIEF_CHECKS_MAX, checkProblem, checksSummary, type OrchestratorCheck, type OrchestratorChecksChange } from "@milagre/shared/orchestrator";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { fonts, useTheme } from "./theme";
import { Field, IconButton, InlineError, Segmented, pressStyle } from "./ui";

const KINDS = [
  { value: "look", title: "Look" },
  { value: "rule", title: "Rule" },
];

function CheckRow({ check, onRemove, first }: { check: OrchestratorCheck; onRemove: (() => void) | null; first: boolean }) {
  const { colors } = useTheme();
  const rule = check.kind === "rule";
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: space.md,
        paddingHorizontal: space.md,
        paddingVertical: space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.line,
      }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon icon={rule ? CommandLineIcon : ViewIcon} tone="ink2" size={18} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          selectable
          accessibilityLabel={`${rule ? "Rule" : "Look"}: ${check.text}`}
          style={
            rule
              ? { color: colors.ink, fontFamily: fonts.mono, fontSize: type.footnote, lineHeight: lineHeight.footnote }
              : { color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }
          }
        >
          {check.text}
        </Text>
        {check.expect ? <Text style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{check.expect}</Text> : null}
      </View>
      {onRemove ? <IconButton label={`Remove ${check.text}`} icon={Cancel01Icon} size={32} tone="ink3" onPress={onRemove} /> : null}
    </View>
  );
}

function AddCheck({ checks, onAdd, first }: { checks: OrchestratorCheck[]; onAdd: (check: OrchestratorCheck) => void; first: boolean }) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<OrchestratorCheck["kind"]>("look");
  const [problem, setProblem] = useState<string | null>(null);
  const add = () => {
    if (!text.trim()) return;
    const check: OrchestratorCheck = { kind, text, expect: "" };
    const why = checkProblem(check, checks);
    setProblem(why);
    if (why) return;
    onAdd(check);
    setText("");
  };
  return (
    <View style={{ gap: space.sm, padding: space.md, borderTopWidth: first ? 0 : 1, borderTopColor: colors.line }}>
      <Field
        label="Add a check"
        hideLabel
        value={text}
        onChangeText={setText}
        placeholder={kind === "rule" ? "A command that exits 0 when it holds" : "Add a check"}
        autoCapitalize={kind === "rule" ? "none" : "sentences"}
        autoCorrect={kind !== "rule"}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={add}
        leading={<Icon icon={PlusSignIcon} tone="ink3" size={18} />}
      />
      <Segmented label="Kind of check" value={kind} options={KINDS} onChange={(value) => setKind(value === "rule" ? "rule" : "look")} />
      <InlineError message={problem} />
    </View>
  );
}

/** The brief's done conditions, folded to one row; open, the owner can remove and add checks until the task starts. */
export function DoneWhen({
  checks,
  editable,
  onChange,
}: {
  checks: OrchestratorCheck[];
  editable: boolean;
  onChange: (change: OrchestratorChecksChange) => void;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  if (!checks.length && !editable) return null;
  const summary = checksSummary(checks);
  return (
    <View style={{ marginTop: space.md }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [
          {
            flexDirection: "row",
            alignItems: "center",
            gap: space.md,
            minHeight: 52,
            paddingHorizontal: open ? 0 : space.md,
            borderRadius: radius.card,
            borderCurve: "continuous",
            borderWidth: open ? 0 : 1,
            borderColor: colors.line,
            backgroundColor: open ? "transparent" : colors.inset,
          },
          pressStyle({ pressed, kind: "row" }),
        ]}
      >
        <Icon icon={CheckListIcon} tone="ink2" size={18} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>
            {checks.length ? summary.title : "No checks yet"}
          </Text>
          {summary.detail ? (
            <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
              {summary.detail}
            </Text>
          ) : null}
        </View>
        <Icon icon={open ? ArrowUp01Icon : ArrowDown01Icon} tone="ink3" size={18} />
      </Pressable>
      {open ? (
        <>
          <View
            style={{
              marginTop: space.sm,
              borderRadius: radius.card,
              borderCurve: "continuous",
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.inset,
              overflow: "hidden",
            }}
          >
            {checks.map((check, index) => (
              <CheckRow key={check.text} check={check} first={index === 0} onRemove={editable ? () => onChange({ remove: check.text }) : null} />
            ))}
            {editable && checks.length < BRIEF_CHECKS_MAX ? (
              <AddCheck checks={checks} first={!checks.length} onAdd={(check) => onChange({ add: check })} />
            ) : null}
          </View>
          {editable ? (
            <Text style={{ marginTop: space.sm, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
              The agent must show each check passing. You can change them until it starts.
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
