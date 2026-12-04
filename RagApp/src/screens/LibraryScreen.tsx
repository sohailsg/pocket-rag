import React, {useCallback, useEffect, useState} from 'react';
import {Alert, FlatList, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {runDbSelfTest} from '../db/selfTest';
import {deleteDocument, listDocuments, sampleChunks, type DocRow} from '../db/repo';
import {pickAndIngest} from '../ingest/ingest';
import {embedder} from '../rag/engine';
import {bm25Search, hybridSearch, vectorSearch, type Hit, type Mode} from '../rag/search';
import {relativeTime, snippet, stripHeading} from '../ui/helpers';
import {Btn, C, Chip, MIN_TAP, SetupCard, useSetup} from '../ui/kit';
import {onModelsChanged} from '../models/manager';
import type {Tab} from '../../App';

/** Result text without the heading that is already shown above it. */
function hitBody(h: Hit, expanded: boolean, query: string): string {
  const text = stripHeading(h.text, h.heading);
  return expanded ? text.replace(/^#{1,6}\s*/gm, '') : snippet(text, query);
}

const SIZES: [number, string][] = [[200, 'Fine'], [400, 'Balanced'], [800, 'Broad']];

export default function LibraryScreen({active, go}: {active: boolean; go: (t: Tab) => void}) {
  const [log, setLog] = useState<string>('Ready');
  const [status, setStatus] = useState<string | null>(null); // import progress / result, shown above the Import button
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState(800);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [embReady, setEmbReady] = useState(embedder.loaded);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Hit[] | null>(null); // null = show the document list
  const [asked, setAsked] = useState(''); // the query the shown results belong to
  const [keywordOnly, setKeywordOnly] = useState(false);
  const [open, setOpen] = useState<number | null>(null); // expanded result id
  const [mode, setMode] = useState<Mode>('vector');
  const [advanced, setAdvanced] = useState(false);
  const setup = useSetup(active);

  const refresh = useCallback(() => {
    setDocs(listDocuments());
    setEmbReady(embedder.loaded);
  }, []);
  useEffect(() => {
    if (active) {
      refresh();
    }
  }, [active, refresh]);
  useEffect(() => onModelsChanged(() => setEmbReady(embedder.loaded)), []);

  const importDoc = async () => {
    setBusy(true);
    setStatus('Choose a Markdown file (and its pictures)…');
    try {
      const r = await pickAndIngest({chunkSize: size, overlap: Math.round(size * 0.15)}, embedder, (d, t) => setStatus(`Reading… embedding part ${d} of ${t}`));
      const im = r?.images;
      const imNote = im?.found
        ? ` Read text from ${im.read} of ${im.found} picture${im.found === 1 ? '' : 's'}.${im.missing.length ? ' For the rest, choose the picture files together with the document.' : ''}`
        : '';
      setStatus(r ? `Added ${r.fileName} (${r.chunks} parts).${imNote}` : null);
      setLog(r ? `Imported ${r.fileName}: ${r.pages} page(s) -> ${r.chunks} chunks in ${r.ms} ms (embedded ${r.embedded} in ${r.embedMs} ms)` : 'Cancelled');
      refresh();
      setup.refresh();
    } catch (e: any) {
      setStatus('Could not import: ' + (e?.message ?? String(e)));
      setLog('Import error: ' + (e?.message ?? String(e)));
    }
    setBusy(false);
  };

  const confirmDelete = (d: DocRow) =>
    Alert.alert(`Delete ${d.file_name}?`, 'It is removed from this phone and can no longer be used for answers. You can import it again later.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteDocument(d.id);
          refresh();
          setup.refresh();
        },
      },
    ]);

  const show = (d: DocRow) => {
    const rows = sampleChunks(d.id, 3);
    setAdvanced(true);
    setLog(
      rows
        .map((r: any) => `#${r.chunk_index} p${r.page ?? '-'} [${r.heading ?? 'no heading'}] (${String(r.text).length} chars)\n${r.text}`)
        .join('\n\n---\n\n'),
    );
  };

  const loadEmbedder = async () => {
    setBusy(true);
    try {
      const t0 = Date.now();
      await embedder.load();
      const v = await embedder.embed('hello');
      setEmbReady(true);
      setLog(`Embedder loaded in ${Date.now() - t0} ms, dim=${v.length}`);
    } catch (e: any) {
      setLog('Embedder error: ' + (e?.message ?? String(e)));
    }
    setBusy(false);
  };

  const search = async () => {
    const q = query.trim();
    if (!q) {
      clearSearch();
      return;
    }
    setBusy(true);
    try {
      let hits: Hit[];
      // Without an embedding model, fall back to keyword search instead of failing.
      const lexical = mode === 'bm25' || !embedder.loaded;
      setKeywordOnly(lexical && mode !== 'bm25');
      if (lexical) {
        hits = bm25Search(q, 8);
      } else {
        const qv = await embedder.embedQuery(q);
        hits = mode === 'vector' ? vectorSearch(qv, embedder.name, 8) : hybridSearch(q, qv, embedder.name, 8);
      }
      setResults(hits);
      setAsked(q);
      setOpen(null);
    } catch (e: any) {
      setStatus('Search failed: ' + (e?.message ?? String(e)));
    }
    setBusy(false);
  };

  const clearSearch = () => {
    setQuery('');
    setResults(null);
    setAsked('');
  };

  const dbTest = () => {
    const r = runDbSelfTest();
    setLog((r.ok ? 'DB OK\n' : 'DB PROBLEM\n') + r.lines.join('\n'));
  };

  return (
    <View style={s.root}>
      <View style={s.searchRow}>
        <TextInput
          style={s.input}
          value={query}
          onChangeText={t => {
            setQuery(t);
            if (!t.trim()) {
              setResults(null);
            }
          }}
          placeholder="Search your documents"
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={search}
          accessibilityLabel="Search your documents"
        />
        {query.length > 0 && (
          <TouchableOpacity onPress={clearSearch} accessibilityRole="button" accessibilityLabel="Clear search" style={s.clear}>
            <Text style={s.clearText}>✕</Text>
          </TouchableOpacity>
        )}
        <Btn label="Search" onPress={search} disabled={busy || !query.trim()} />
      </View>
      <FlatList<any>
        style={s.list}
        data={results ?? docs}
        keyboardShouldPersistTaps="handled"
        keyExtractor={d => (results ? 'h' : 'd') + String(d.id)}
        ListHeaderComponent={
          results ? (
            <Text style={s.resultsHead}>
              {results.length ? `${results.length} passage${results.length === 1 ? '' : 's'} for “${asked}”` : ''}
              {keywordOnly && results.length ? ' · keyword match only (no search model active)' : ''}
              {!keywordOnly && results.length > 0 && results.every(h => h.ranks && h.ranks[0] == null) ? '\nNo exact word matches. Showing the closest passages by meaning.' : ''}
            </Text>
          ) : (
            <SetupCard steps={setup.steps} next={setup.next} go={t => go(t)} />
          )
        }
        ListEmptyComponent={
          results ? (
            <View style={s.empty}>
              <Text style={s.emptyTitle}>No matches for “{asked}”</Text>
              <Text style={s.muted}>Try different or fewer words. Search looks inside the text of your imported documents.</Text>
            </View>
          ) : (
            <View style={s.empty}>
              <Text style={s.emptyTitle}>No documents yet</Text>
              <Text style={s.muted}>Import a Markdown (.md) file. To read text inside its pictures, select the picture files together with it. It stays on this phone and you can then ask questions about it in Chat.</Text>
            </View>
          )
        }
        renderItem={({item}) =>
          results ? (
            <TouchableOpacity
              onPress={() => setOpen(o => (o === item.id ? null : item.id))}
              accessibilityRole="button"
              accessibilityState={{expanded: open === item.id}}
              style={s.hit}>
              <Text style={s.hitTitle}>{item.file}{item.page != null ? ` · p.${item.page}` : ''}</Text>
              {item.heading ? <Text style={s.muted}>{item.heading}</Text> : null}
              {hitBody(item, open === item.id, asked) ? <Text style={s.hitText}>{hitBody(item, open === item.id, asked)}</Text> : null}
            </TouchableOpacity>
          ) : (
          <View style={s.doc}>
            <TouchableOpacity style={s.docMain} onPress={() => show(item)} accessibilityRole="button" accessibilityLabel={`${item.file_name}, ${item.chunk_count} parts, added ${relativeTime(item.imported_at)}. Show preview`}>
              <Text style={s.docName} numberOfLines={1}>{item.file_name}</Text>
              <Text style={s.muted}>{item.file_type.toUpperCase()} · {item.chunk_count} parts · {relativeTime(item.imported_at)}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => confirmDelete(item)} accessibilityRole="button" accessibilityLabel={`Delete ${item.file_name}`} style={s.del}>
              <Text style={s.delText}>Delete</Text>
            </TouchableOpacity>
          </View>
          )
        }
        ListFooterComponent={
          <View>
            <TouchableOpacity onPress={() => setAdvanced(a => !a)} accessibilityRole="button" accessibilityState={{expanded: advanced}} style={s.advBtn}>
              <Text style={s.advText}>Advanced {advanced ? '▴' : '▾'}</Text>
            </TouchableOpacity>
            {advanced && (
              <View>
                <Text style={s.label}>Part size (how finely documents are split before import)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.rowScroll}>
                  {SIZES.map(([n, name]) => (
                    <Chip key={n} label={`${name} (${n})`} on={size === n} onPress={() => setSize(n)} />
                  ))}
                </ScrollView>
                <Btn label={embReady ? 'Embedder loaded' : 'Load embedder'} onPress={loadEmbedder} disabled={busy || embReady} kind="ghost" />
                <Text style={s.label}>Search method</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.rowScroll}>
                  {(['bm25', 'vector', 'hybrid'] as Mode[]).map(m => (
                    <Chip key={m} label={m} on={mode === m} onPress={() => setMode(m)} />
                  ))}
                </ScrollView>
                <Btn label="DB test" onPress={dbTest} disabled={busy} kind="ghost" style={{marginTop: 8}} />
                <ScrollView style={s.box} nestedScrollEnabled>
                  <Text selectable>{log}</Text>
                </ScrollView>
              </View>
            )}
          </View>
        }
      />
      {!embReady && (
        <Text style={s.warn}>No embedding model is active, so new documents are only searchable by keyword. Open Models → Use on an embedding model.</Text>
      )}
      {status && <Text style={s.status} accessibilityLiveRegion="polite">{status}</Text>}
      <Btn label={busy ? 'Working…' : '+ Import document'} onPress={importDoc} disabled={busy} style={s.import} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  list: {flex: 1},
  empty: {paddingVertical: 24},
  emptyTitle: {fontSize: 18, fontWeight: '700', color: C.text, marginBottom: 6},
  doc: {flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: '#eee', minHeight: 64},
  docMain: {flex: 1, minHeight: MIN_TAP, justifyContent: 'center', paddingVertical: 8},
  docName: {fontWeight: '600', fontSize: 16, color: C.text},
  del: {minHeight: MIN_TAP, minWidth: 72, justifyContent: 'center', alignItems: 'center'},
  delText: {color: C.danger, fontWeight: '700'},
  muted: {color: C.muted},
  advBtn: {minHeight: MIN_TAP, justifyContent: 'center'},
  advText: {color: C.primary, fontWeight: '700'},
  label: {color: C.muted, marginTop: 10, marginBottom: 6},
  rowScroll: {flexGrow: 0, marginBottom: 6},
  row: {flexDirection: 'row', gap: 10, alignItems: 'center'},
  searchRow: {flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 8},
  clear: {minHeight: MIN_TAP, minWidth: MIN_TAP, justifyContent: 'center', alignItems: 'center', marginLeft: -64},
  clearText: {color: C.muted, fontSize: 18},
  resultsHead: {color: C.muted, marginBottom: 6},
  hit: {borderBottomWidth: 1, borderColor: '#eee', paddingVertical: 12, minHeight: MIN_TAP},
  hitTitle: {fontWeight: '700', color: C.text, marginBottom: 2},
  hitText: {color: C.text, lineHeight: 21, marginTop: 2},
  input: {flex: 1, borderWidth: 1, borderColor: '#bbb', borderRadius: 8, paddingHorizontal: 10, height: MIN_TAP},
  box: {maxHeight: 260, borderWidth: 1, borderColor: '#ccc', padding: 8, marginTop: 10},
  warn: {color: '#8a4b00', backgroundColor: '#FFF4E0', borderRadius: 8, padding: 10, marginTop: 6},
  status: {color: C.text, marginTop: 6},
  import: {marginTop: 8, marginBottom: 4},
});
