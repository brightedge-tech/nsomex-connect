import { useEffect, useState, type ReactNode } from 'react';
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export type InlineSelectOption = { value: string; label: string };

type Props = {
  label: string;
  value: string;
  options: InlineSelectOption[];
  onChange: (value: string) => void;
  placeholder: string;
};

export function InlineOptionList({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  useEffect(() => {
    Keyboard.dismiss();
  }, []);

  return (
    <ScrollView
      style={[styles.options, style]}
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator
    >
      {children}
    </ScrollView>
  );
}

export default function InlineSelect({ label, value, options, onChange, placeholder }: Props) {
  const [expanded, setExpanded] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        style={styles.trigger}
        onPress={() => setExpanded((current) => !current)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <Text style={selected ? styles.value : styles.placeholder}>
          {selected?.label ?? placeholder}
        </Text>
        <Text style={styles.chevron}>{expanded ? '⌃' : '⌄'}</Text>
      </Pressable>
      {expanded ? (
        <InlineOptionList>
          {options.map((option) => (
            <Pressable
              key={option.value}
              style={[styles.option, option.value === value && styles.optionSelected]}
              onPress={() => {
                onChange(option.value);
                setExpanded(false);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: option.value === value }}
            >
              <Text style={option.value === value ? styles.optionTextSelected : styles.optionText}>
                {option.label}
              </Text>
            </Pressable>
          ))}
        </InlineOptionList>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 12 },
  label: { color: '#16804A', fontSize: 12, fontWeight: '800', marginBottom: 6 },
  trigger: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#DDE7DF',
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 11,
  },
  value: { color: '#15251A', fontSize: 13, flex: 1 },
  placeholder: { color: '#89958A', fontSize: 13, flex: 1 },
  chevron: { color: '#16804A', fontSize: 18, fontWeight: '800', paddingLeft: 8 },
  options: {
    borderWidth: 1,
    borderColor: '#DDE7DF',
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    marginTop: 5,
    maxHeight: 200,
  },
  option: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 11 },
  optionSelected: { backgroundColor: '#EAF6EE' },
  optionText: { color: '#536358', fontSize: 13 },
  optionTextSelected: { color: '#16804A', fontSize: 13, fontWeight: '800' },
});
