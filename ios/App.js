import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';
import ViewShot from 'react-native-view-shot';
import { WebView } from 'react-native-webview';
import { analyzeChartImages } from './chart-analysis';
import { beginChatGPTSignIn, completeChatGPTSignIn, getChatGPTConnection } from './chatgpt-oauth';

const MARKETS = [
  { label: 'XAUUSD', symbol: 'OANDA:XAUUSD' },
  { label: 'BTCUSD', symbol: 'BITSTAMP:BTCUSD' },
  { label: 'XAGUSD', symbol: 'OANDA:XAGUSD' },
  { label: 'GBPUSD', symbol: 'OANDA:GBPUSD' },
  { label: 'EURUSD', symbol: 'OANDA:EURUSD' },
  { label: 'USDJPY', symbol: 'OANDA:USDJPY' },
  { label: 'AUDUSD', symbol: 'OANDA:AUDUSD' },
  { label: 'NZDUSD', symbol: 'OANDA:NZDUSD' },
  { label: 'EURGBP', symbol: 'OANDA:EURGBP' },
  { label: 'EURJPY', symbol: 'OANDA:EURJPY' },
  { label: 'GBPJPY', symbol: 'OANDA:GBPJPY' }
];

function chartUrl(symbol, interval, nonce) {
  const params = new URLSearchParams({ symbol, interval, theme: 'dark', style: '1', timezone: 'Etc/UTC', hide_side_toolbar: '1', hide_top_toolbar: '1', hide_legend: '1', allow_symbol_change: '0', _capture: String(nonce) });
  return `https://www.tradingview.com/widgetembed/?${params.toString()}`;
}

function Choice({ active, label, onPress }) {
  return <Pressable onPress={onPress} style={[styles.choice, active && styles.choiceActive]}><Text style={[styles.choiceText, active && styles.choiceTextActive]}>{label}</Text></Pressable>;
}

function ChartPanel({ market, label, interval, nonce, viewRef, onLoaded }) {
  const source = useMemo(() => ({ uri: chartUrl(market.symbol, interval, nonce) }), [market.symbol, interval, nonce]);
  return <View style={styles.chartCard}>
    <View style={styles.chartTitle}><Text style={styles.chartTitleText}>{market.label}</Text><Text style={styles.chartTimeframe}>{label}</Text></View>
    <ViewShot ref={viewRef} style={styles.shot} options={{ format: 'jpg', quality: 0.8, width: 1400, height: 900, result: 'data-uri' }}>
      <WebView key={`${market.symbol}-${interval}-${nonce}`} source={source} style={styles.chart} javaScriptEnabled domStorageEnabled onLoadEnd={() => onLoaded(interval)} />
    </ViewShot>
  </View>;
}

export default function App() {
  const [market, setMarket] = useState(MARKETS[0]);
  const [connection, setConnection] = useState('Not connected');
  const [connected, setConnected] = useState(false);
  const [chartReady, setChartReady] = useState(false);
  const [interval, setInterval] = useState('60');
  const [chartNonce, setChartNonce] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const chart = useRef(null);
  const captureTask = useRef(null);

  useEffect(() => {
    getChatGPTConnection().then((saved) => {
      if (!saved) return;
      setConnected(true);
      setConnection(`ChatGPT plan connected: ${saved.email || 'approved'}`);
    }).catch(() => {});
  }, []);

  const changeMarket = (next) => { setMarket(next); setChartReady(false); setChartNonce((value) => value + 1); setAnalysis(null); };
  const connect = async () => {
    try {
      setConnection('Opening secure ChatGPT sign-in…');
      const callback = await beginChatGPTSignIn();
      const result = await completeChatGPTSignIn(callback);
      setConnected(true);
      setConnection(`ChatGPT plan connected: ${result.email || 'approved'}`);
    } catch (error) { setConnected(false); setConnection(error.message || 'Connection did not complete'); }
  };
  const captureInterval = (nextInterval) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (captureTask.current?.interval === nextInterval) {
        captureTask.current = null;
        reject(new Error(`${nextInterval === '1D' ? '1D' : nextInterval === '240' ? '4H' : '1H'} chart did not render in time. Try Analyze again.`));
      }
    }, 20_000);
    captureTask.current = { interval: nextInterval, resolve, reject, timeout };
    setChartReady(false);
    setInterval(nextInterval);
    setChartNonce((value) => value + 1);
  });
  const onChartLoaded = (loadedInterval) => {
    setChartReady(true);
    const task = captureTask.current;
    if (!task || task.interval !== loadedInterval) return;
    setTimeout(async () => {
      if (captureTask.current !== task) return;
      try {
        const image = await chart.current.capture();
        if (image.length < 20_000) throw new Error(`${loadedInterval === '1D' ? '1D' : loadedInterval === '240' ? '4H' : '1H'} chart rendered blank. Try Analyze again.`);
        clearTimeout(task.timeout);
        captureTask.current = null;
        task.resolve(image);
      } catch (error) {
        clearTimeout(task.timeout);
        captureTask.current = null;
        task.reject(error);
      }
    }, 4000);
  };
  const analyze = async () => {
    if (!chartReady) { setAnalysis({ error: 'The live chart is still loading. Wait a moment, then analyze.' }); return; }
    try {
      setAnalyzing(true); setAnalysis(null);
      const image1d = await captureInterval('1D');
      const image4h = await captureInterval('240');
      const image1h = await captureInterval('60');
      const image15m = await captureInterval('15');
      setAnalysis(await analyzeChartImages(market.label, image1d, image4h, image1h, image15m));
    } catch (error) { setAnalysis({ error: error.message || 'Analysis could not complete.' }); }
    finally { setAnalyzing(false); }
  };

  return <SafeAreaView style={styles.page}><StatusBar style="light" /><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.header}><Text style={styles.eyebrow}>TRDAPP / IOS VISUAL REVIEW</Text><Text style={styles.title}>Chart workspace</Text><Text style={styles.subtitle}>One live chart is captured sequentially: 1D for bias, 4H for structure and 1H for entry.</Text></View>
    <Text style={styles.label}>MARKET</Text><View style={styles.choices}>{MARKETS.map((item) => <Choice key={item.label} active={market.label === item.label} label={item.label} onPress={() => changeMarket(item)} />)}</View>
    <ChartPanel market={market} label={interval === '1D' ? '1D MACRO BIAS' : interval === '240' ? '4H STRUCTURE' : '1H ENTRY'} interval={interval} nonce={chartNonce} viewRef={chart} onLoaded={onChartLoaded} />
    <View style={styles.card}><Text style={styles.eyebrow}>ANALYSIS STATUS</Text><Text style={styles.cardTitle}>{connection}</Text><Text style={styles.copy}>No candles are invented and the app does not force a setup. It returns a pending limit only when 1D bias, 4H structure and 1H evidence satisfy the existing JSON contract.</Text><Pressable style={[styles.connect, connected && styles.connected]} onPress={connect}><Text style={styles.connectText}>{connected ? 'Reconnect ChatGPT' : 'Continue with ChatGPT'}</Text></Pressable><Pressable style={[styles.analyze, (analyzing || !connected) && styles.disabled]} onPress={analyze} disabled={analyzing || !connected}><Text style={styles.analyzeText}>{analyzing ? 'Capturing charts and analyzing…' : connected ? 'Analyze 1D + 4H + 1H charts' : 'Connect ChatGPT to analyze'}</Text></Pressable>{analyzing && <ActivityIndicator color="#3ae0bd" style={styles.spinner} />}</View>
    {analysis && <View style={styles.result}><Text style={styles.eyebrow}>{analysis.error ? 'ANALYSIS ERROR' : 'STRICT JSON RESULT'}</Text><Text selectable style={styles.json}>{analysis.error || JSON.stringify(analysis, null, 2)}</Text></View>}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#091215' }, content: { padding: 18, paddingBottom: 34 }, header: { marginTop: 18, marginBottom: 22 }, eyebrow: { color: '#3ae0bd', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 }, title: { color: '#eef4f5', fontSize: 31, fontWeight: '800', marginTop: 7 }, subtitle: { color: '#a9babd', lineHeight: 21, marginTop: 8 }, label: { color: '#9aa9ad', fontSize: 11, fontWeight: '800', letterSpacing: 1.1, marginTop: 15, marginBottom: 8 }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, choice: { borderColor: '#2c454b', borderWidth: 1, borderRadius: 8, paddingHorizontal: 13, paddingVertical: 8, backgroundColor: '#122126' }, choiceActive: { borderColor: '#3ae0bd', backgroundColor: '#123a36' }, choiceText: { color: '#a9babd', fontWeight: '700', fontSize: 13 }, choiceTextActive: { color: '#83f6db' }, chartCard: { height: 420, overflow: 'hidden', borderRadius: 13, borderColor: '#2c454b', borderWidth: 1, backgroundColor: '#0b1518', marginTop: 18 }, chartTitle: { height: 42, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#122126', borderBottomColor: '#2c454b', borderBottomWidth: 1 }, chartTitleText: { color: '#eef4f5', fontWeight: '700' }, chartTimeframe: { color: '#3ae0bd', fontWeight: '800' }, shot: { flex: 1 }, chart: { flex: 1 }, card: { borderColor: '#2c454b', borderWidth: 1, borderRadius: 13, backgroundColor: '#122126', padding: 18, marginTop: 18 }, cardTitle: { color: '#eef4f5', fontSize: 18, fontWeight: '800', marginTop: 6, marginBottom: 8 }, copy: { color: '#b7c6c9', lineHeight: 21 }, connect: { backgroundColor: '#3ae0bd', borderRadius: 9, padding: 12, marginTop: 16, alignItems: 'center' }, connected: { backgroundColor: '#77a79a' }, connectText: { color: '#05241f', fontWeight: '800' }, analyze: { borderWidth: 1, borderColor: '#3ae0bd', borderRadius: 9, padding: 12, marginTop: 10, alignItems: 'center' }, analyzeText: { color: '#83f6db', fontWeight: '800' }, disabled: { opacity: 0.55 }, spinner: { marginTop: 12 }, result: { borderColor: '#2c454b', borderWidth: 1, borderRadius: 13, backgroundColor: '#101d21', padding: 15, marginTop: 18 }, json: { color: '#d6e5e8', fontFamily: 'Courier', fontSize: 11, lineHeight: 16, marginTop: 10 }
});
