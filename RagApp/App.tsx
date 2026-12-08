import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {SafeAreaProvider, useSafeAreaInsets} from 'react-native-safe-area-context';
import LibraryScreen from './src/screens/LibraryScreen';
import ChatScreen from './src/screens/ChatScreen';
import EvalScreen from './src/screens/EvalScreen';
import ModelsScreen from './src/screens/ModelsScreen';
import VoiceScreen from './src/screens/VoiceScreen';
import {C, MIN_TAP} from './src/ui/kit';
import {restoreModels} from './src/models/manager';

export type Tab = 'voice' | 'library' | 'chat' | 'models' | 'eval';
const LABEL: Record<Tab, string> = {voice: 'Talk', library: 'Library', chat: 'Chat', models: 'Models', eval: 'Eval'};

// RN's own SafeAreaView only pads on iOS. On Android (edge-to-edge) the status bar and the system navigation bar
// (thin gesture handle or 48 dp 3-button bar) draw over the app, so pad by the real insets instead.
export default function App() {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  );
}

function Shell() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('voice');
  // The evaluation harness is a research tool: always there in debug builds, in release builds a long press on "Library" toggles it.
  const [evalOn, setEvalOn] = useState(__DEV__);
  const tabs: Tab[] = evalOn ? ['voice', 'library', 'chat', 'models', 'eval'] : ['voice', 'library', 'chat', 'models'];
  const go = (t: Tab) => setTab(t);
  useEffect(() => {
    restoreModels(); // reload the models used last time
  }, []);
  return (
    <View style={[s.root, {paddingTop: insets.top + 8}]}>
      {/* All screens stay mounted so their state survives tab switches. */}
      <View style={[s.pane, tab !== 'voice' && s.hidden]}>
        <VoiceScreen active={tab === 'voice'} go={go} />
      </View>
      <View style={[s.pane, tab !== 'library' && s.hidden]}>
        <LibraryScreen active={tab === 'library'} go={go} />
      </View>
      <View style={[s.pane, tab !== 'chat' && s.hidden]}>
        <ChatScreen active={tab === 'chat'} go={go} />
      </View>
      <View style={[s.pane, tab !== 'models' && s.hidden]}>
        <ModelsScreen />
      </View>
      {evalOn && (
        <View style={[s.pane, tab !== 'eval' && s.hidden]}>
          <EvalScreen />
        </View>
      )}
      {/* Tabs at the bottom: inside thumb reach. */}
      <View style={[s.tabs, {paddingBottom: insets.bottom + 8}]} accessibilityRole="tablist">
        {tabs.map(t => (
          <TouchableOpacity
            key={t}
            onPress={() => setTab(t)}
            onLongPress={t === 'library' ? () => setEvalOn(v => !v) : undefined}
            accessibilityRole="tab"
            accessibilityState={{selected: tab === t}}
            style={[s.tab, tab === t && s.tabOn]}>
            <Text style={[s.tabText, tab === t && s.tabTextOn]}>{LABEL[t]}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, paddingHorizontal: 16, backgroundColor: C.bg},
  tabs: {flexDirection: 'row', gap: 8, paddingTop: 8, borderTopWidth: 1, borderColor: C.line},
  tab: {flex: 1, minHeight: MIN_TAP, justifyContent: 'center', alignItems: 'center', borderRadius: 24},
  tabOn: {backgroundColor: C.soft},
  tabText: {fontWeight: '600', color: C.muted},
  tabTextOn: {color: C.primary},
  pane: {flex: 1},
  hidden: {display: 'none'},
});
