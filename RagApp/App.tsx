import React, {useEffect, useState} from 'react';
import {SafeAreaView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import LibraryScreen from './src/screens/LibraryScreen';
import ChatScreen from './src/screens/ChatScreen';
import EvalScreen from './src/screens/EvalScreen';
import ModelsScreen from './src/screens/ModelsScreen';
import {C, MIN_TAP} from './src/ui/kit';
import {restoreModels} from './src/models/manager';

export type Tab = 'library' | 'chat' | 'models' | 'eval';
const LABEL: Record<Tab, string> = {library: 'Library', chat: 'Chat', models: 'Models', eval: 'Eval'};

export default function App() {
  const [tab, setTab] = useState<Tab>('library');
  // The evaluation harness is a research tool: always there in debug builds, in release builds a long press on "Library" toggles it.
  const [evalOn, setEvalOn] = useState(__DEV__);
  const tabs: Tab[] = evalOn ? ['library', 'chat', 'models', 'eval'] : ['library', 'chat', 'models'];
  const go = (t: Tab) => setTab(t);
  useEffect(() => {
    restoreModels(); // reload the models used last time
  }, []);
  return (
    <SafeAreaView style={s.root}>
      {/* All screens stay mounted so their state survives tab switches. */}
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
      <View style={s.tabs} accessibilityRole="tablist">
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
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, paddingHorizontal: 16, paddingTop: 28, backgroundColor: C.bg},
  tabs: {flexDirection: 'row', gap: 8, paddingTop: 8, paddingBottom: 20, borderTopWidth: 1, borderColor: C.line},
  tab: {flex: 1, minHeight: MIN_TAP, justifyContent: 'center', alignItems: 'center', borderRadius: 24},
  tabOn: {backgroundColor: C.soft},
  tabText: {fontWeight: '600', color: C.muted},
  tabTextOn: {color: C.primary},
  pane: {flex: 1},
  hidden: {display: 'none'},
});
