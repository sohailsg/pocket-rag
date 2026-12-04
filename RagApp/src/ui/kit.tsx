import React, {useCallback, useEffect, useState} from 'react';
import {StyleSheet, Text, TouchableOpacity, View, type StyleProp, type ViewStyle} from 'react-native';
import {listDocuments} from '../db/repo';
import {listModelFiles} from '../models/files';
import {isEmbeddingModel} from '../models/names';
import {nextStep, setupSteps, type SetupStep} from './helpers';

export const C = {primary: '#1565C0', onPrimary: '#fff', danger: '#B71C1C', text: '#1b1b1b', muted: '#5f5f5f', line: '#d6d6d6', bg: '#fff', soft: '#EEF4FB'};
export const MIN_TAP = 48; // dp, Android guideline

export function Chip({label, on, onPress, hint}: {label: string; on?: boolean; onPress: () => void; hint?: string}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{selected: !!on}}
      style={[k.chip, on && k.chipOn]}>
      <Text style={[k.chipText, on && k.chipTextOn]}>{on ? '✓ ' : ''}{label}</Text>
    </TouchableOpacity>
  );
}

export function Btn({label, onPress, kind = 'primary', disabled, style}: {label: string; onPress: () => void; kind?: 'primary' | 'danger' | 'ghost'; disabled?: boolean; style?: StyleProp<ViewStyle>}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: !!disabled}}
      style={[k.btn, kind === 'danger' && {backgroundColor: C.danger}, kind === 'ghost' && k.ghost, disabled && {opacity: 0.45}, style]}>
      <Text style={[k.btnText, kind === 'ghost' && {color: C.primary}]}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Installed models and imported documents, refreshed whenever `active` turns true. */
export function useSetup(active: boolean) {
  const [state, setState] = useState({chatInstalled: false, embedInstalled: false, docCount: 0});
  const refresh = useCallback(async () => {
    try {
      const models = await listModelFiles();
      setState({
        chatInstalled: models.some(m => !isEmbeddingModel(m.name)),
        embedInstalled: models.some(m => isEmbeddingModel(m.name)),
        docCount: listDocuments().length,
      });
    } catch {
      /* native module unavailable (tests): keep defaults */
    }
  }, []);
  useEffect(() => {
    if (active) {
      refresh();
    }
  }, [active, refresh]);
  const steps = setupSteps(state);
  return {steps, next: nextStep(steps), refresh};
}

const GO: Record<SetupStep['id'], {tab: 'models' | 'library'; cta: string}> = {
  chat: {tab: 'models', cta: 'Open Models'},
  embed: {tab: 'models', cta: 'Open Models'},
  doc: {tab: 'library', cta: 'Open Library'},
};

/** Shown until all three setup steps are done; the button always points to the next one. */
export function SetupCard({steps, next, go}: {steps: SetupStep[]; next: SetupStep | null; go: (t: 'models' | 'library') => void}) {
  if (!next) {
    return null;
  }
  return (
    <View style={k.card} accessibilityRole="summary">
      <Text style={k.cardTitle}>Get started</Text>
      {steps.map((s, i) => (
        <Text key={s.id} style={[k.step, s.done && {color: C.muted}]} accessibilityLabel={`Step ${i + 1}: ${s.label}${s.done ? ', done' : ''}`}>
          {s.done ? '✓' : `${i + 1}.`} {s.label}
        </Text>
      ))}
      <Text style={k.cardNote}>Everything runs on this phone, nothing is uploaded. Models are .gguf files you copy to the device once.</Text>
      <Btn label={`${next.label} →`} onPress={() => go(GO[next.id].tab)} />
    </View>
  );
}

export const k = StyleSheet.create({
  chip: {minHeight: MIN_TAP, justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1, borderColor: C.primary, borderRadius: 24, marginRight: 8},
  chipOn: {backgroundColor: C.primary},
  chipText: {color: C.primary, fontWeight: '600'},
  chipTextOn: {color: C.onPrimary},
  btn: {minHeight: MIN_TAP, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18, borderRadius: 24, backgroundColor: C.primary},
  ghost: {backgroundColor: 'transparent', borderWidth: 1, borderColor: C.primary},
  btnText: {color: C.onPrimary, fontWeight: '700'},
  card: {backgroundColor: C.soft, borderRadius: 16, padding: 16, marginVertical: 8},
  cardTitle: {fontSize: 18, fontWeight: '700', marginBottom: 8, color: C.text},
  step: {fontSize: 16, marginVertical: 3, color: C.text},
  cardNote: {color: C.muted, marginVertical: 10},
});
