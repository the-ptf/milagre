import React from "react";
import { Pressable, View } from "react-native";
import {
  Box,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuPopup,
  Host,
  Icon,
  RNHostView,
  SelectableDropdownMenuItem,
  Text,
  useMaterialColors,
  type MenuShapePosition,
} from "@expo/ui/jetpack-compose";
import { padding, verticalScroll } from "@expo/ui/jetpack-compose/modifiers";
import { BrainIcon } from "../icon-data";
import { Icon as MenuIcon } from "../icons";
import type { MenuSection } from "./menu";

type Item = MenuSection["items"][number];

const CHECK = require("../../assets/menu-icons/check.xml");
const ICON_SIZE = 20;
const POPUP = { clippingEnabled: false };
const SHADOW_ROOM = padding(4, 2, 4, 8);

/**
 * The Android pull-down menu: one Material 3 Expressive card in a Compose popup. It stands in for expo-ui's `MenuView`,
 * whose scrolling popup clips its card to the card's own bounds and cuts the card's shadow; here the scroll area leaves
 * room for it.
 */
export function ComposeMenu({
  items,
  shouldOpenOnLongPress,
  onOpen,
  onClose,
  onSelect,
  testID,
  children,
}: {
  items: Item[];
  shouldOpenOnLongPress: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  testID: string;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const open = () => {
    if (expanded) return;
    setExpanded(true);
    onOpen();
  };
  const dismiss = () => {
    setExpanded(false);
    onClose();
  };
  return (
    <View testID={testID}>
      <Host matchContents>
        <Box>
          <RNHostView matchContents>
            <Pressable
              onPress={shouldOpenOnLongPress ? undefined : open}
              onLongPress={shouldOpenOnLongPress ? open : undefined}
              android_disableSound
              focusable={false}
              accessible={false}
            >
              {children}
            </Pressable>
          </RNHostView>
          <DropdownMenuPopup expanded={expanded} onDismissRequest={dismiss} properties={POPUP} modifiers={[verticalScroll(), SHADOW_ROOM]}>
            <MenuCard items={items} onSelect={onSelect} dismiss={dismiss} />
          </DropdownMenuPopup>
        </Box>
      </Host>
    </View>
  );
}

function MenuCard({ items, onSelect, dismiss }: { items: Item[]; onSelect: (id: string) => void; dismiss: () => void }) {
  return (
    <DropdownMenuGroup shapes={{ index: 0, count: 1 }}>
      {items.map((item, index) => (
        <MenuRow key={item.id} item={item} shape={{ index, count: items.length }} onSelect={onSelect} dismiss={dismiss} />
      ))}
    </DropdownMenuGroup>
  );
}

function MenuRow({ item, shape, onSelect, dismiss }: { item: Item; shape: MenuShapePosition; onSelect: (id: string) => void; dismiss: () => void }) {
  const [submenu, setSubmenu] = React.useState(false);
  const { error, onSurfaceVariant } = useMaterialColors();
  const colors = item.destructive ? { textColor: error, disabledTextColor: error, leadingIconColor: error, disabledLeadingIconColor: error } : undefined;
  const supporting = item.subtitle ? (
    <DropdownMenuItem.SupportingText>
      <Text>{item.subtitle}</Text>
    </DropdownMenuItem.SupportingText>
  ) : null;
  if (item.submenu?.length)
    return (
      <Box>
        <DropdownMenuItem enabled={!item.disabled} shape={shape} elementColors={colors} onClick={() => setSubmenu(true)}>
          <DropdownMenuItem.Text>
            <Text>{`${item.title}  ›`}</Text>
          </DropdownMenuItem.Text>
          {supporting}
        </DropdownMenuItem>
        <DropdownMenuPopup
          expanded={submenu}
          onDismissRequest={() => setSubmenu(false)}
          anchorPosition="end"
          properties={POPUP}
          modifiers={[verticalScroll(), SHADOW_ROOM]}
        >
          <MenuCard
            items={item.submenu}
            onSelect={onSelect}
            dismiss={() => {
              setSubmenu(false);
              dismiss();
            }}
          />
        </DropdownMenuPopup>
      </Box>
    );
  const choose = () => {
    onSelect(item.id);
    dismiss();
  };
  if (item.checked !== undefined)
    return (
      <SelectableDropdownMenuItem
        selected={item.checked}
        enabled={!item.disabled}
        shapes={shape}
        colors={colors && { ...colors, selectedTextColor: colors.textColor, selectedLeadingIconColor: colors.leadingIconColor }}
        onClick={choose}
      >
        <SelectableDropdownMenuItem.Text>
          <Text>{item.title}</Text>
        </SelectableDropdownMenuItem.Text>
        {item.subtitle ? (
          <SelectableDropdownMenuItem.SupportingText>
            <Text>{item.subtitle}</Text>
          </SelectableDropdownMenuItem.SupportingText>
        ) : null}
        <SelectableDropdownMenuItem.SelectedLeadingIcon>
          <Icon source={CHECK} size={ICON_SIZE} />
        </SelectableDropdownMenuItem.SelectedLeadingIcon>
      </SelectableDropdownMenuItem>
    );
  return (
    <DropdownMenuItem enabled={!item.disabled} shape={shape} elementColors={colors} onClick={choose}>
      {item.systemImage === "brain" ? (
        <DropdownMenuItem.LeadingIcon>
          <RNHostView matchContents>
            <MenuIcon icon={BrainIcon} size={ICON_SIZE} color={onSurfaceVariant} />
          </RNHostView>
        </DropdownMenuItem.LeadingIcon>
      ) : null}
      <DropdownMenuItem.Text>
        <Text>{item.title}</Text>
      </DropdownMenuItem.Text>
      {supporting}
    </DropdownMenuItem>
  );
}
