import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';
import ViewShot from 'react-native-view-shot';
import { WebView } from 'react-native-webview';
import { analyzeChartImages } from './chart-analysis';
import { beginChatGPTSignIn, completeChatGPTSignIn, getChatGPTConnection } from './chatgpt-oauth';

const MARKETS = [{ label: 'XAUUSD', symbol: 'OANDA:XAUUSD' }, { label: 'BTCUSD', symbol: 'BITSTAMP:BTCUSD' }, { label: 'XAGUSD', symbol: 'OANDA:XAGUSD' }, { label: 'GBPUSD', symbol: 'OANDA:GBPUSD' }];

function chartUrl(symbol, interval) {
  const params = new URLSearchParams({ symbol, interval, theme: 'dark', style: '1', timezone: 'Etc/UTC', hide_side_toolbar: '0', allow_symbol_change: '0' });
  return `https://www.tradingview.com/widgetembed/?${params.toString()}`;
}

function Choice({ active, label, onPress }) {
  return <Pressable onPress={onPress} style={[styles.choice, active && styles.choiceActive]}><Text style={[styles.choiceText, active && styles.choiceTextActive]}>{label}</Text></Pressable>;
}

function ChartPanel({ market, label, interval, viewRef, onLoaded }) {
  const source = useMemo(() => ({ uri: chartUrl(market.symbol, interval) }), [market.symbol, interval]);
  return <View style={styles.chartCard}>
    <View style={styles.chartTitle}><Text style={styles.chartTitleText}>{market.label}</Text><Text style={styles.chartTimeframe}>{label}</Text></View>
    <ViewShot ref={viewRef} style={styles.shot} options={{ format: 'jpg', quality: 0.48, width: 900, height: 620, result: 'data-uri' }}>
      <WebView source={source} style={styles.chart} javaScriptEnabled domStorageEnabled onLoadEnd={onLoaded} />
    </ViewShot>
  </View>;
}

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function captureDailyChart(ref) {
  let best = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await wait(2200);
    const image = await ref.current.capture();
    if (image.length > best.length) best = image;
  }
  if (best.length < 20_000) throw new Error('The 1D chart is not rendered yet. Wait for visible daily candles, then analyze again.');
  return best;
}

export default function App() {
  const [market, setMarket] = useState(MARKETS[0]);
  const [connection, setConnection] = useState('Not connected');
  const [connected, setConnected] = useState(false);
  const [chartsReady, setChartsReady] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const chart1d = useRef(null);
  const chart4h = useRef(null);
  const chart1h = useRef(null);

  useEffect(() => {
    getChatGPTConnection().then((saved) => {
      if (!saved) return;
      setConnected(true);
      setConnection(`ChatGPT plan connected: ${saved.email || 'approved'}`);
    }).catch(() => {});
  }, []);

  const changeMarket = (next) => { setMarket(next); setChartsReady(0); setAnalysis(null); };
  const connect = async () => {
    try {
      setConnection('Opening secure ChatGPT sign-in…');
      const callback = await beginChatGPTSignIn();
      const result = await completeChatGPTSignIn(callback);
      setConnected(true);
      setConnection(`ChatGPT plan connected: ${result.email || 'approved'}`);
    } catch (error) { setConnected(false); setConnection(error.message || 'Connection did not complete'); }
  };
  const analyze = async () => {
    if (chartsReady < 3) { setAnalysis({ error: 'The live 1D, 4H and 1H charts are still loading. Wait a moment, then analyze.' }); return; }
    try {
      setAnalyzing(true); setAnalysis(null);
      const [image1d, image4h, image1h] = await Promise.all([captureDailyChart(chart1d), chart4h.current.capture(), chart1h.current.capture()]);
      setAnalysis(await analyzeChartImages(market.label, image1d, image4h, image1h));
    } catch (error) { setAnalysis({ error: error.message || 'Analysis could not complete.' }); }
    finally { setAnalyzing(false); }
  };

  return <SafeAreaView style={styles.page}><StatusBar style="light" /><ScrollView contentContainerStyle={styles.content} removeClippedSubviews={false}>
    <View style={styles.header}><Text style={styles.eyebrow}>TRDAPP / IOS VISUAL REVIEW</Text><Text style={styles.title}>Chart workspace</Text><Text style={styles.subtitle}>The review uses 1D for macro bias, 4H for structure and 1H for the entry zone.</Text></View>
    <Text style={styles.label}>MARKET</Text><View style={styles.choices}>{MARKETS.map((item) => <Choice key={item.label} active={market.label === item.label} label={item.label} onPress={() => changeMarket(item)} />)}</View>
    <ChartPanel market={market} label="1D MACRO BIAS" interval="1D" viewRef={chart1d} onLoaded={() => setChartsReady((ready) => Math.min(3, ready + 1))} />
    <ChartPanel market={market} label="4H STRUCTURE" interval="240" viewRef={chart4h} onLoaded={() => setChartsReady((ready) => Math.min(3, ready + 1))} />
    <ChartPanel market={market} label="1H ENTRY" interval="60" viewRef={chart1h} onLoaded={() => setChartsReady((ready) => Math.min(3, ready + 1))} />
    <View style={styles.card}><Text style={styles.eyebrow}>ANALYSIS STATUS</Text><Text style={styles.cardTitle}>{connection}</Text><Text style={styles.copy}>No candles are invented and the app does not force a setup. It returns a pending limit only when 1D bias, 4H structure and 1H evidence satisfy the existing JSON contract.</Text><Pressable style={[styles.connect, connected && styles.connected]} onPress={connect}><Text style={styles.connectText}>{connected ? 'Reconnect ChatGPT' : 'Continue with ChatGPT'}</Text></Pressable><Pressable style={[styles.analyze, (analyzing || !connected) && styles.disabled]} onPress={analyze} disabled={analyzing || !connected}><Text style={styles.analyzeText}>{analyzing ? 'Capturing charts and analyzing…' : connected ? 'Analyze 1D + 4H + 1H charts' : 'Connect ChatGPT to analyze'}</Text></Pressable>{analyzing && <ActivityIndicator color="#3ae0bd" style={styles.spinner} />}</View>
    {analysis && <View style={styles.result}><Text style={styles.eyebrow}>{analysis.error ? 'ANALYSIS ERROR' : 'STRICT JSON RESULT'}</Text><Text selectable style={styles.json}>{analysis.error || JSON.stringify(analysis, null, 2)}</Text></View>}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#091215' }, content: { padding: 18, paddingBottom: 34 }, header: { marginTop: 18, marginBottom: 22 }, eyebrow: { color: '#3ae0bd', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 }, title: { color: '#eef4f5', fontSize: 31, fontWeight: '800', marginTop: 7 }, subtitle: { color: '#a9babd', lineHeight: 21, marginTop: 8 }, label: { color: '#9aa9ad', fontSize: 11, fontWeight: '800', letterSpacing: 1.1, marginTop: 15, marginBottom: 8 }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, choice: { borderColor: '#2c454b', borderWidth: 1, borderRadius: 8, paddingHorizontal: 13, paddingVertical: 8, backgroundColor: '#122126' }, choiceActive: { borderColor: '#3ae0bd', backgroundColor: '#123a36' }, choiceText: { color: '#a9babd', fontWeight: '700', fontSize: 13 }, choiceTextActive: { color: '#83f6db' }, chartCard: { height: 420, overflow: 'hidden', borderRadius: 13, borderColor: '#2c454b', borderWidth: 1, backgroundColor: '#0b1518', marginTop: 18 }, chartTitle: { height: 42, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#122126', borderBottomColor: '#2c454b', borderBottomWidth: 1 }, chartTitleText: { color: '#eef4f5', fontWeight: '700' }, chartTimeframe: { color: '#3ae0bd', fontWeight: '800' }, shot: { flex: 1 }, chart: { flex: 1 }, card: { borderColor: '#2c454b', borderWidth: 1, borderRadius: 13, backgroundColor: '#122126', padding: 18, marginTop: 18 }, cardTitle: { color: '#eef4f5', fontSize: 18, fontWeight: '800', marginTop: 6, marginBottom: 8 }, copy: { color: '#b7c6c9', lineHeight: 21 }, connect: { backgroundColor: '#3ae0bd', borderRadius: 9, padding: 12, marginTop: 16, alignItems: 'center' }, connected: { backgroundColor: '#77a79a' }, connectText: { color: '#05241f', fontWeight: '800' }, analyze: { borderWidth: 1, borderColor: '#3ae0bd', borderRadius: 9, padding: 12, marginTop: 10, alignItems: 'center' }, analyzeText: { color: '#83f6db', fontWeight: '800' }, disabled: { opacity: 0.55 }, spinner: { marginTop: 12 }, result: { borderColor: '#2c454b', borderWidth: 1, borderRadius: 13, backgroundColor: '#101d21', padding: 15, marginTop: 18 }, json: { color: '#d6e5e8', fontFamily: 'Courier', fontSize: 11, lineHeight: 16, marginTop: 10 }
});
