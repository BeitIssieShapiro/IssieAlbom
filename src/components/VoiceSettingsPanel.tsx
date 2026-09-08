import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useVoice } from '../contexts/VoiceContext';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../contexts/LanguageContext';
import { Voice } from '../services/TextToSpeechService';

interface Option {
  id: string;
  label: string;
}

/** A labelled row of mutually exclusive pill buttons. */
function ButtonRow({
  title, options, selectedId, onSelect,
}: {
  title: string;
  options: Option[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const { colors, borderRadius, spacing } = useTheme();
  const { isRTL } = useLanguage();

  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text
        allowFontScaling={false}
        style={[styles.rowTitle, { color: colors.textSecondary, textAlign: isRTL ? 'right' : 'left' }]}
      >
        {title}
      </Text>
      <View style={[styles.row, isRTL && { flexDirection: 'row-reverse' }]}>
        {options.map(opt => {
          const selected = opt.id === selectedId;
          return (
            <TouchableOpacity
              key={opt.id}
              onPress={() => onSelect(opt.id)}
              activeOpacity={0.7}
              style={[
                styles.pill,
                {
                  borderRadius: borderRadius.medium,
                  backgroundColor: selected ? colors.primary : colors.cardBackground,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                allowFontScaling={false}
                style={[styles.pillText, { color: selected ? '#FFF' : colors.textPrimary }]}
              >
                {opt.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

export function VoiceSettingsPanel() {
  const {
    rate, pitch, voiceId, voices, voicesLoading, setRate, setPitch, setVoice, testVoice,
  } = useVoice();
  const { colors, borderRadius, spacing } = useTheme();
  const { t, isRTL } = useLanguage();

  const [expanded, setExpanded] = useState(false);
  const [langQuery, setLangQuery] = useState('');

  const rateOptions: Option[] = [
    { id: 'slow', label: t('voice.slow') },
    { id: 'normal', label: t('voice.normal') },
    { id: 'fast', label: t('voice.fast') },
  ];

  const pitchOptions: Option[] = [
    { id: 'low', label: t('voice.low') },
    { id: 'normal', label: t('voice.normal') },
    { id: 'high', label: t('voice.high') },
  ];

  const currentRateId = rate <= 0.3 ? 'slow' : rate >= 0.7 ? 'fast' : 'normal';
  const currentPitchId = pitch <= 0.8 ? 'low' : pitch >= 1.2 ? 'high' : 'normal';

  const handleRate = useCallback((id: string) => {
    const map: Record<string, number> = { slow: 0.3, normal: 0.5, fast: 0.7 };
    setRate(map[id] ?? 0.5);
  }, [setRate]);

  const handlePitch = useCallback((id: string) => {
    const map: Record<string, number> = { low: 0.8, normal: 1.0, high: 1.2 };
    setPitch(map[id] ?? 1.0);
  }, [setPitch]);

  const selectedVoice = voices.find(v => v.id === voiceId);

  // Group voices by language prefix, filtered by the search box
  const groups = useMemo(() => {
    const out: { lang: string; voices: Voice[] }[] = [];
    voices.forEach(v => {
      const lang = (v.language ?? '').split('-')[0];
      const group = out.find(g => g.lang === lang);
      if (group) group.voices.push(v);
      else out.push({ lang, voices: [v] });
    });
    const q = langQuery.trim().toLowerCase();
    if (!q) return out;
    return out.filter(g =>
      g.lang.toLowerCase().includes(q) ||
      g.voices.some(v => v.name.toLowerCase().includes(q) || v.language.toLowerCase().includes(q))
    );
  }, [voices, langQuery]);

  return (
    <View>
      <ButtonRow
        title={t('voice.speechSpeed')}
        options={rateOptions}
        selectedId={currentRateId}
        onSelect={handleRate}
      />
      <ButtonRow
        title={t('voice.pitch')}
        options={pitchOptions}
        selectedId={currentPitchId}
        onSelect={handlePitch}
      />

      <Text
        allowFontScaling={false}
        style={[styles.rowTitle, { color: colors.textSecondary, textAlign: isRTL ? 'right' : 'left' }]}
      >
        {t('voice.selectVoice')}
      </Text>

      <View style={[styles.pickerControl, isRTL && { flexDirection: 'row-reverse' }]}>
        <TouchableOpacity
          style={[
            styles.pickerDropdown,
            { backgroundColor: colors.cardBackground, borderColor: colors.border, borderRadius: borderRadius.medium },
            isRTL && { flexDirection: 'row-reverse' },
          ]}
          onPress={() => {
            setExpanded(e => {
              if (e) setLangQuery('');
              return !e;
            });
          }}
          activeOpacity={0.7}
        >
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[styles.pickerValue, { color: colors.textPrimary, textAlign: isRTL ? 'right' : 'left' }]}
          >
            {selectedVoice ? `${selectedVoice.name} (${selectedVoice.language})` : t('voice.none')}
          </Text>
          <Text allowFontScaling={false} style={[styles.pickerArrow, { color: colors.textSecondary }]}>
            {expanded ? '▲' : '▼'}
          </Text>
        </TouchableOpacity>

        {selectedVoice && (
          <TouchableOpacity
            style={[styles.testButton, { backgroundColor: colors.primary, borderRadius: borderRadius.medium }]}
            onPress={() => testVoice(selectedVoice.id, selectedVoice.language)}
            activeOpacity={0.7}
          >
            <Text allowFontScaling={false} style={styles.testButtonText}>{t('voice.test')}</Text>
          </TouchableOpacity>
        )}
      </View>

      {expanded && (
        voicesLoading ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: spacing.md }} />
        ) : (
          <View style={[styles.dropdownList, { backgroundColor: colors.cardBackground, borderRadius: borderRadius.medium }]}>
            <View style={[styles.searchRow, { borderBottomColor: colors.border }, isRTL && { flexDirection: 'row-reverse' }]}>
              <TextInput
                style={[styles.searchInput, { color: colors.textPrimary, textAlign: isRTL ? 'right' : 'left' }]}
                value={langQuery}
                onChangeText={setLangQuery}
                placeholder={t('voice.searchLanguage')}
                placeholderTextColor={colors.textSecondary}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
              />
            </View>

            {groups.length === 0 && (
              <Text allowFontScaling={false} style={[styles.noResults, { color: colors.textSecondary }]}>
                {t('voice.noLanguageMatches')}
              </Text>
            )}

            {groups.map(group => (
              <View key={group.lang}>
                <Text allowFontScaling={false} style={[styles.langHeader, { color: colors.textSecondary }]}>
                  {group.lang.toUpperCase()}
                </Text>
                {group.voices.map(v => {
                  const selected = voiceId === v.id;
                  return (
                    <View
                      key={v.id}
                      style={[
                        styles.voiceRow,
                        { borderBottomColor: colors.border },
                        isRTL && { flexDirection: 'row-reverse' },
                      ]}
                    >
                      <TouchableOpacity
                        style={styles.voiceInfo}
                        onPress={() => {
                          setVoice(v.id, v.language);
                          setExpanded(false);
                          setLangQuery('');
                        }}
                      >
                        <Text
                          allowFontScaling={false}
                          style={[
                            styles.voiceName,
                            { color: selected ? colors.primary : colors.textPrimary, textAlign: isRTL ? 'right' : 'left' },
                          ]}
                        >
                          {v.name}
                        </Text>
                        <Text
                          allowFontScaling={false}
                          style={[styles.voiceLang, { color: colors.textSecondary, textAlign: isRTL ? 'right' : 'left' }]}
                        >
                          {v.language}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.voiceTestBtn}
                        onPress={() => testVoice(v.id, v.language)}
                        activeOpacity={0.7}
                      >
                        <Text allowFontScaling={false} style={[styles.voiceTestBtnText, { color: colors.primary }]}>
                          {t('voice.test')}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rowTitle: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  row: { flexDirection: 'row', gap: 8 },
  pill: { flex: 1, paddingVertical: 10, alignItems: 'center', borderWidth: 1 },
  pillText: { fontSize: 14, fontWeight: '600' },
  pickerControl: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pickerDropdown: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1,
  },
  pickerValue: { flex: 1, fontSize: 14, fontWeight: '500' },
  pickerArrow: { fontSize: 10, marginHorizontal: 8 },
  testButton: { paddingHorizontal: 16, paddingVertical: 10 },
  testButtonText: { fontSize: 14, fontWeight: '600', color: '#FFF' },
  dropdownList: { marginTop: 8, overflow: 'hidden' },
  searchRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 14, padding: 0 },
  noResults: { fontSize: 13, textAlign: 'center', paddingVertical: 16 },
  langHeader: { fontSize: 11, fontWeight: '700', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
  voiceRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  voiceInfo: { flex: 1, paddingHorizontal: 12, paddingVertical: 10 },
  voiceName: { fontSize: 14, fontWeight: '500' },
  voiceLang: { fontSize: 11, marginTop: 2 },
  voiceTestBtn: { paddingHorizontal: 14, paddingVertical: 10 },
  voiceTestBtnText: { fontSize: 13, fontWeight: '600' },
});
