import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "@/components/ui/AppText";
import { getColors, radius, spacing } from "@/lib/ui/theme";
import { getPwaPlatform, shouldShowPwaInstallNotice } from "@/lib/pwa/runtime";

type Props = {
  dismissed: boolean;
  onDismiss: () => void;
};

function getInstallHint(platform: ReturnType<typeof getPwaPlatform>): string {
  if (platform === "android") {
    return "Chrome menu → Install app or Add to Home screen.";
  }
  if (platform === "ios") {
    return "Safari Share → Add to Home Screen.";
  }
  return "Use your browser’s install or Add to Home screen option.";
}

export function PwaInstallNotice({ dismissed, onDismiss }: Props) {
  const colors = getColors();
  const insets = useSafeAreaInsets();
  const platform = useMemo(() => getPwaPlatform(), []);
  if (!shouldShowPwaInstallNotice({ dismissed })) return null;

  return (
    <View
      style={[
        styles.wrap,
        {
          borderColor: colors.borderLight,
          backgroundColor: colors.backgroundSecondary,
          paddingTop: Math.max(insets.top, spacing.sm),
        },
      ]}
    >
      <View style={styles.copy}>
        <AppText variant="captionBold">Add The Golf Society Hub to your Home Screen</AppText>
        <AppText variant="caption" color="secondary" style={styles.line}>
          {getInstallHint(platform)}
        </AppText>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss install notice"
        onPress={onDismiss}
        style={({ pressed }) => [styles.dismiss, { opacity: pressed ? 0.72 : 1 }]}
      >
        <AppText variant="captionBold" color="secondary">
          Dismiss
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderBottomWidth: 1,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  line: {
    marginTop: 4,
  },
  dismiss: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
  },
});
