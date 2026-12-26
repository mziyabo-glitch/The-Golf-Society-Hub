/**
 * ManCo control + member-visible label for per-society OOM counting.
 */

import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "@/components/ui/AppText";
import { AppInput } from "@/components/ui/AppInput";
import { Card } from "@/components/ui/Card";
import { PrimaryButton } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { getColors, spacing } from "@/lib/ui/theme";
import { interaction, webPointerStyle } from "@/lib/ui/interaction";
import {
  OOM_BEST_N_DEFAULT,
  OOM_BEST_N_PRESETS,
  OOM_COUNTING_MODE_ALL,
  OOM_COUNTING_MODE_BEST_N,
  formatOomCountingRuleLabel,
  parseOomBestN,
  validateOomCountingSave,
  type OomCountingMode,
  type OomCountingRule,
} from "@/lib/scoring/oomCountingMode";

type Props = {
  rule: OomCountingRule;
  canManage: boolean;
  saving?: boolean;
  error?: string | null;
  onSave?: (rule: OomCountingRule) => void;
};

export function OomCountingModeCard({ rule, canManage, saving = false, error, onSave }: Props) {
  const colors = getColors();
  const [mode, setMode] = useState<OomCountingMode>(rule.mode);
  const [bestN, setBestN] = useState<number>(rule.bestN ?? OOM_BEST_N_DEFAULT);
  const [customN, setCustomN] = useState(String(rule.bestN ?? OOM_BEST_N_DEFAULT));
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setMode(rule.mode);
    const nextN = rule.bestN ?? OOM_BEST_N_DEFAULT;
    setBestN(nextN);
    setCustomN(String(nextN));
    setLocalError(null);
  }, [rule.mode, rule.bestN]);

  const previewRule = useMemo<OomCountingRule>(
    () => (mode === OOM_COUNTING_MODE_BEST_N ? { mode, bestN } : { mode: OOM_COUNTING_MODE_ALL, bestN }),
    [mode, bestN],
  );

  const dirty =
    previewRule.mode !== rule.mode ||
    (previewRule.mode === OOM_COUNTING_MODE_BEST_N && previewRule.bestN !== rule.bestN);

  const applyBestN = (n: number) => {
    setBestN(n);
    setCustomN(String(n));
    setLocalError(null);
  };

  const handleSave = () => {
    const parsedCustom = parseOomBestN(customN);
    const nextN = mode === OOM_COUNTING_MODE_BEST_N ? parsedCustom : bestN;
    const validated = validateOomCountingSave({ mode, bestN: nextN });
    if (!validated.ok) {
      setLocalError(validated.message);
      return;
    }
    setLocalError(null);
    onSave?.(validated.rule);
  };

  return (
    <Card variant="default" padding="md" style={{ marginBottom: spacing.md }}>
      <AppText variant="captionBold" color="secondary">
        Counting rule
      </AppText>
      <AppText variant="bodyBold" style={{ marginTop: spacing.xs }}>
        {formatOomCountingRuleLabel(rule)}
      </AppText>
      <AppText variant="small" color="secondary" style={{ marginTop: spacing.xs }}>
        Official OOM event points stay the same. This only changes which games are included in the season total.
      </AppText>

      {canManage ? (
        <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
          <View
            style={{
              flexDirection: "row",
              backgroundColor: colors.backgroundTertiary,
              borderRadius: 14,
              padding: 4,
              gap: 4,
            }}
          >
            {(
              [
                { id: OOM_COUNTING_MODE_ALL, label: "All games" },
                { id: OOM_COUNTING_MODE_BEST_N, label: "Best N" },
              ] as const
            ).map((item) => {
              const selected = mode === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.label}
                  onPress={() => {
                    setMode(item.id);
                    setLocalError(null);
                  }}
                  style={({ pressed }) => [
                    {
                      flex: 1,
                      minHeight: 40,
                      borderRadius: 12,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: selected ? colors.surface : "transparent",
                      borderWidth: selected ? 1 : 0,
                      borderColor: selected ? colors.primary : "transparent",
                      opacity: pressed ? interaction.pressOpacity : 1,
                    },
                    webPointerStyle(),
                  ]}
                >
                  <AppText variant="bodySmall" color={selected ? "primary" : "secondary"} style={{ fontWeight: "600" }}>
                    {item.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          {mode === OOM_COUNTING_MODE_BEST_N ? (
            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
                {OOM_BEST_N_PRESETS.map((preset) => {
                  const selected = bestN === preset && customN === String(preset);
                  return (
                    <Pressable
                      key={preset}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`Best ${preset} OOM games`}
                      onPress={() => applyBestN(preset)}
                      style={({ pressed }) => [
                        {
                          minHeight: 40,
                          paddingHorizontal: spacing.md,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: selected ? colors.primary : colors.border,
                          backgroundColor: selected ? colors.primary + "14" : colors.surface,
                          alignItems: "center",
                          justifyContent: "center",
                          opacity: pressed ? interaction.pressOpacity : 1,
                        },
                        webPointerStyle(),
                      ]}
                    >
                      <AppText variant="bodySmall" color={selected ? "primary" : "secondary"} style={{ fontWeight: "600" }}>
                        Best {preset}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
              <AppText variant="caption" color="secondary">
                Custom N
              </AppText>
              <AppInput
                value={customN}
                onChangeText={(text) => {
                  setCustomN(text);
                  const parsed = parseOomBestN(text);
                  if (parsed != null) setBestN(parsed);
                  setLocalError(null);
                }}
                keyboardType="number-pad"
                placeholder="e.g. 8"
                accessibilityLabel="Custom best N OOM games"
              />
            </View>
          ) : null}

          {localError || error ? (
            <InlineNotice variant="error" message={localError || error || ""} />
          ) : null}

          <PrimaryButton onPress={handleSave} disabled={!dirty || saving} loading={saving} size="md">
            Save counting rule
          </PrimaryButton>
        </View>
      ) : (
        <AppText variant="small" color="muted" style={{ marginTop: spacing.sm }}>
          ManCo can change this for the society.
        </AppText>
      )}
    </Card>
  );
}
