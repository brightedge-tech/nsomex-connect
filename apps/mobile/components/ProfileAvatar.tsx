import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

type Props = {
  uri?: string | null;
  name?: string | null;
  size?: number;
  accessibilityLabel?: string;
};

function initials(name: string | null | undefined) {
  const parts = name?.trim().split(/\s+/).filter(Boolean) ?? [];
  return (
    parts
      .slice(0, 2)
      .map((part) => part[0]?.toLocaleUpperCase() ?? '')
      .join('') || 'N'
  );
}

export default function ProfileAvatar({ uri, name, size = 48, accessibilityLabel }: Props) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const imageUri = uri && uri !== failedUri ? uri : null;

  return imageUri ? (
    <Image
      source={{ uri: imageUri }}
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}
      onError={() => setFailedUri(imageUri)}
      accessible
      accessibilityLabel={accessibilityLabel ?? name ?? 'NSOMEX Connect'}
    />
  ) : (
    <View
      style={[styles.fallback, { width: size, height: size, borderRadius: size / 2 }]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? name ?? 'NSOMEX Connect'}
    >
      <Text style={[styles.initials, { fontSize: Math.max(14, size * 0.34) }]}>
        {initials(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { backgroundColor: '#E8F0EB' },
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E8F0EB',
    borderWidth: 1,
    borderColor: '#D8E5DC',
  },
  initials: { color: '#16804A', fontWeight: '900' },
});
