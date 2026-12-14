import { ArrowDown01Icon, ArrowUpDownIcon, Cancel01Icon, SlidersHorizontalIcon } from "./icon-data";
import { Icon, type IconData } from "./icons";
import { RESET_FILTERS, type FilterChipMenu } from "./pull-requests-page";
import { space } from "./design-tokens";
import { Chip } from "./primitives/chip";
import { PageScroll, PullDown } from "./ui";

const LEADING: Partial<Record<FilterChipMenu["id"], IconData>> = { sort: ArrowUpDownIcon, more: SlidersHorizontalIcon };

/** The chips under the Pull requests title: Reset when anything is off its default, then one chip per filter. */
export function PullRequestFilterChips({ chips, changed, onSelect }: { chips: FilterChipMenu[]; changed: boolean; onSelect: (id: string) => void }) {
  return (
    <PageScroll
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: space.xs, paddingBottom: space.md, gap: space.md }}
    >
      {changed ? (
        <Chip
          label="Reset"
          accessibilityLabel="Reset filters"
          leading={<Icon icon={Cancel01Icon} tone="ink2" size={12} strokeWidth={2} />}
          onPress={() => onSelect(RESET_FILTERS)}
        />
      ) : null}
      {chips.map((chip) => {
        const leading = LEADING[chip.id];
        const tone = chip.changed ? "onInk" : "ink2";
        return (
          <PullDown
            key={chip.id}
            label={`${chip.title}: ${chip.value}`}
            title={chip.id === "more" ? "More filters" : undefined}
            sections={chip.sections}
            onSelect={onSelect}
          >
            <Chip
              label={chip.value}
              selected={chip.changed}
              leading={leading ? <Icon icon={leading} tone={tone} size={12} strokeWidth={2} /> : undefined}
              trailing={<Icon icon={ArrowDown01Icon} tone={chip.changed ? "onInk" : "ink3"} size={12} strokeWidth={2} />}
            />
          </PullDown>
        );
      })}
    </PageScroll>
  );
}
