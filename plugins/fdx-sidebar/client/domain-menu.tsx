import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Domain } from "../shared/domains";
import { type Anchor, Dropdown } from "./dropdown";
import { useT } from "./i18n";
import { MenuItem } from "./workspace-actions";

/** What the domain dropdown shows: a domain's menu, the editor (new or existing), or the move-to-domain picker. */
export type DomainUi =
  | { readonly kind: "menu"; readonly domainId: string }
  | { readonly kind: "edit"; readonly domainId: string | null; readonly assign?: { readonly workspaceKey: string } }
  | { readonly kind: "assign"; readonly workspaceKey: string; readonly title: string; readonly current: string | null };

export interface DomainEdit {
  readonly label: string;
  readonly icon: string;
  readonly branchPrefixes: readonly string[];
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  autoFocus,
  onSubmit,
  theme,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  autoFocus?: boolean;
  onSubmit?(): void;
  theme: PluginTheme;
}) {
  return (
    <View style={{ gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15 }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.foregroundMuted}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        onSubmitEditing={onSubmit}
        style={{
          height: 28,
          paddingHorizontal: 8,
          paddingVertical: 0,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          color: theme.colors.foreground,
          backgroundColor: theme.colors.surface0,
          fontSize: 13,
          lineHeight: 18,
        }}
      />
    </View>
  );
}

function DomainEditor({
  domain,
  onSave,
  theme,
}: {
  domain: Domain | null;
  onSave(edit: DomainEdit): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const [label, setLabel] = useState(domain?.label ?? "");
  const [icon, setIcon] = useState(domain?.icon ?? "");
  const [prefixes, setPrefixes] = useState((domain?.branchPrefixes ?? []).join(", "));
  useEffect(() => {
    setLabel(domain?.label ?? "");
    setIcon(domain?.icon ?? "");
    setPrefixes((domain?.branchPrefixes ?? []).join(", "));
  }, [domain]);
  const submit = () => {
    if (!label.trim()) return;
    onSave({
      label: label.trim(),
      icon: icon.trim(),
      branchPrefixes: prefixes
        .split(",")
        .map((prefix) => prefix.trim())
        .filter(Boolean),
    });
  };
  return (
    <View style={{ paddingBottom: 4 }}>
      <Field label={t("domains.name")} value={label} onChange={setLabel} autoFocus onSubmit={submit} theme={theme} />
      <Field label={t("domains.icon")} value={icon} onChange={setIcon} placeholder="📦" onSubmit={submit} theme={theme} />
      <Field
        label={t("domains.branchPrefixes")}
        value={prefixes}
        onChange={setPrefixes}
        placeholder="asf-29, box/"
        onSubmit={submit}
        theme={theme}
      />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15, paddingHorizontal: 8, paddingBottom: 6 }}>
        {t("domains.branchPrefixesHint")}
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("common.save")}
          disabled={!label.trim()}
          onPress={submit}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
            paddingHorizontal: 12,
            height: 28,
            borderRadius: 6,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: hovered ? theme.colors.accent : theme.colors.surface2,
            opacity: label.trim() ? 1 : 0.5,
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{t("common.save")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The domain dropdown: a domain's ⋯ menu (edit, move up or down, delete), the editor for a new or existing domain,
 * and the "Move to domain" picker for a workspace.
 */
export function DomainDropdown({
  ui,
  domains,
  anchor,
  onClose,
  onOpen,
  onSaveDomain,
  onMoveDomain,
  onDeleteDomain,
  onAssign,
  theme,
}: {
  ui: DomainUi | null;
  /** The focused project's domains, in display order. */
  domains: readonly Domain[];
  anchor: Anchor | null;
  onClose(): void;
  /** Switches the dropdown to another page. */
  onOpen(next: DomainUi): void;
  onSaveDomain(domainId: string | null, edit: DomainEdit, assign?: { workspaceKey: string }): void;
  onMoveDomain(domainId: string, offset: -1 | 1): void;
  onDeleteDomain(domainId: string): void;
  onAssign(workspaceKey: string, domainId: string | null): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setConfirmDelete(false), [ui]);
  const domainOf = (id: string | null) => (id ? (domains.find((domain) => domain.id === id) ?? null) : null);
  const title =
    ui?.kind === "edit"
      ? ui.domainId
        ? t("domains.editTitle", { name: domainOf(ui.domainId)?.label ?? "" })
        : t("domains.newTitle")
      : ui?.kind === "assign"
        ? t("domains.moveTitle", { name: ui.title })
        : undefined;
  return (
    <Dropdown
      open={ui !== null}
      anchor={anchor}
      onClose={onClose}
      title={title}
      width={ui?.kind === "edit" ? 272 : 248}
      onBack={
        ui?.kind === "edit" && ui.domainId && !ui.assign ? () => onOpen({ kind: "menu", domainId: ui.domainId as string }) : undefined
      }
      theme={theme}
    >
      {ui?.kind === "menu" ? (
        (() => {
          const index = domains.findIndex((domain) => domain.id === ui.domainId);
          return (
            <>
              <MenuItem label={t("domains.edit")} icon="Pencil" onPress={() => onOpen({ kind: "edit", domainId: ui.domainId })} theme={theme} />
              <MenuItem
                label={t("domains.moveUp")}
                icon="ArrowUp"
                disabled={index <= 0}
                onPress={() => onMoveDomain(ui.domainId, -1)}
                theme={theme}
              />
              <MenuItem
                label={t("domains.moveDown")}
                icon="ArrowDown"
                disabled={index < 0 || index >= domains.length - 1}
                onPress={() => onMoveDomain(ui.domainId, 1)}
                theme={theme}
              />
              <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />
              <MenuItem
                label={confirmDelete ? t("domains.deleteConfirm") : t("domains.delete")}
                icon="Trash2"
                danger
                onPress={() => (confirmDelete ? onDeleteDomain(ui.domainId) : setConfirmDelete(true))}
                theme={theme}
              />
              {confirmDelete ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15, paddingHorizontal: 8, paddingBottom: 4 }}>
                  {t("domains.deleteHint")}
                </Text>
              ) : null}
            </>
          );
        })()
      ) : null}
      {ui?.kind === "edit" ? (
        <DomainEditor
          domain={domainOf(ui.domainId)}
          onSave={(edit) => onSaveDomain(ui.domainId, edit, ui.assign)}
          theme={theme}
        />
      ) : null}
      {ui?.kind === "assign" ? (
        <>
          <MenuItem
            label={t("domains.unassigned")}
            icon="Check"
            iconColor={ui.current === null ? undefined : "transparent"}
            role="checkbox"
            checked={ui.current === null}
            onPress={() => onAssign(ui.workspaceKey, null)}
            theme={theme}
          />
          {domains.map((domain) => (
            <MenuItem
              key={domain.id}
              label={domain.icon ? `${domain.icon}  ${domain.label}` : domain.label}
              icon="Check"
              iconColor={ui.current === domain.id ? undefined : "transparent"}
              role="checkbox"
              checked={ui.current === domain.id}
              onPress={() => onAssign(ui.workspaceKey, domain.id)}
              theme={theme}
            />
          ))}
          <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />
          <MenuItem
            label={t("domains.new")}
            icon="Plus"
            onPress={() => onOpen({ kind: "edit", domainId: null, assign: { workspaceKey: ui.workspaceKey } })}
            theme={theme}
          />
        </>
      ) : null}
    </Dropdown>
  );
}
