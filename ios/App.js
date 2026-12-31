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

function resultTone(analysis) {
  if (!analysis || analysis.error) return styles.resultNeutral;
  if (analysis.action === 'BUY_LIMIT') return styles.resultBuy;
  if (analysis.action === 'SELL_LIMIT') return styles.resultSell;
  return styles.resultNoTrade;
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
  const [marketOpen, setMarketOpen] = useState(false);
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
    <View style={styles.header}><Text style={styles.eyebrow}>TRDAPP / IOS VISUAL REVIEW</Text><Text style={styles.title}>Chart workspace</Text><Text style={styles.subtitle}>One live chart is captured sequentially: 1D bias, 4H/1H structure and 15M entry refinement.</Text></View>
    <Text style={styles.label}>MARKET</Text><Pressable style={styles.marketSelect} onPress={() => setMarketOpen((value) => !value)}><Text style={styles.marketValue}>{market.label}</Text><Text style={styles.chevron}>{marketOpen ? '⌃' : '⌄'}</Text></Pressable>{marketOpen && <View style={styles.marketMenu}>{MARKETS.map((item) => <Pressable key={item.label} style={[styles.marketOption, market.label === item.label && styles.marketOptionActive]} onPress={() => { changeMarket(item); setMarketOpen(false); }}><Text style={[styles.marketOptionText, market.label === item.label && styles.marketOptionTextActive]}>{item.label}</Text>{market.label === item.label && <Text style={styles.check}>✓</Text>}</Pressable>)}</View>}
    <ChartPanel market={market} label={interval === '1D' ? '1D MACRO BIAS' : interval === '240' ? '4H STRUCTURE' : interval === '60' ? '1H STRUCTURE' : '15M ENTRY'} interval={interval} nonce={chartNonce} viewRef={chart} onLoaded={onChartLoaded} />
    <View style={styles.card}><Text style={styles.eyebrow}>ANALYSIS STATUS</Text><Text style={styles.cardTitle}>{connection}</Text><Text style={styles.copy}>No candles are invented and the app does not force a setup. It uses 1D bias, 4H/1H structure and 15M entry refinement.</Text><Pressable style={[styles.connect, connected && styles.connected]} onPress={connect}><Text style={styles.connectText}>{connected ? 'Reconnect ChatGPT' : 'Continue with ChatGPT'}</Text></Pressable><Pressable style={[styles.analyze, (analyzing || !connected) && styles.disabled]} onPress={analyze} disabled={analyzing || !connected}><Text style={styles.analyzeText}>{analyzing ? 'Capturing charts and analyzing…' : connected ? 'Analyze 1D + 4H + 1H + 15M charts' : 'Connect ChatGPT to analyze'}</Text></Pressable>{analyzing && <ActivityIndicator color="#3ae0bd" style={styles.spinner} />}</View>
    {analysis && <View style={[styles.result, resultTone(analysis)]}><Text style={styles.resultTitle}>{analysis.error ? 'ANALYSIS ERROR' : analysis.action || 'RESULT'}</Text><Text style={styles.resultMeta}>{analysis.error ? 'Try again' : analysis.reason_code || 'Validated response'}</Text><Text selectable style={styles.json}>{analysis.error || JSON.stringify(analysis, null, 2)}</Text></View>}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  marketSelect: { height: 46, borderRadius: 12, backgroundColor: '#102328', paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, marketMenu: { marginTop: 6, borderRadius: 12, backgroundColor: '#102328', padding: 5 }, marketOption: { minHeight: 38, borderRadius: 9, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, marketOptionActive: { backgroundColor: '#16463f' }, marketOptionText: { color: '#a5b8ba', fontSize: 13, fontWeight: '700' }, marketOptionTextActive: { color: '#b8fff0' }, check: { color: '#6de8cf', fontWeight: '900' }, chevron: { color: '#6de8cf', fontSize: 22, fontWeight: '700' },
  page: { flex: 1, backgroundColor: '#071014' }, content: { padding: 16, paddingBottom: 28 }, header: { marginTop: 10, marginBottom: 14 }, eyebrow: { color: '#6de8cf', fontSize: 10, fontWeight: '800', letterSpacing: 1.5 }, title: { color: '#f1f7f7', fontSize: 28, fontWeight: '800', marginTop: 5 }, subtitle: { color: '#82979b', fontSize: 13, lineHeight: 18, marginTop: 5 }, marketRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }, label: { color: '#82979b', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 }, marketValue: { color: '#f1f7f7', fontSize: 16, fontWeight: '800' }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }, choice: { borderColor: '#20373d', borderWidth: 1, borderRadius: 18, paddingHorizontal: 11, paddingVertical: 6, backgroundColor: '#0d1b20' }, choiceActive: { borderColor: '#6de8cf', backgroundColor: '#123d38' }, choiceText: { color: '#8fa5a8', fontWeight: '700', fontSize: 11 }, choiceTextActive: { color: '#b8fff0' }, chartCard: { height: 400, overflow: 'hidden', borderRadius: 16, backgroundColor: '#0b171b', marginTop: 14 }, chartTitle: { height: 38, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#102328' }, chartTitleText: { color: '#f1f7f7', fontWeight: '800' }, chartTimeframe: { color: '#6de8cf', fontSize: 11, fontWeight: '800' }, shot: { flex: 1 }, chart: { flex: 1 }, card: { borderRadius: 16, backgroundColor: '#102328', padding: 16, marginTop: 14 }, cardTitle: { color: '#f1f7f7', fontSize: 16, fontWeight: '800', marginTop: 5, marginBottom: 5 }, copy: { color: '#9bb0b3', fontSize: 12, lineHeight: 17 }, connect: { backgroundColor: '#6de8cf', borderRadius: 10, padding: 12, marginTop: 14, alignItems: 'center' }, connected: { backgroundColor: '#8caea6' }, connectText: { color: '#06221d', fontWeight: '800' }, analyze: { backgroundColor: '#1ad0ad', borderRadius: 10, padding: 13, marginTop: 8, alignItems: 'center' }, analyzeText: { color: '#03231e', fontWeight: '900' }, disabled: { opacity: 0.45 }, spinner: { marginTop: 10 }, result: { borderRadius: 16, padding: 15, marginTop: 14 }, resultNeutral: { backgroundColor: '#17272c' }, resultBuy: { backgroundColor: '#103c35' }, resultSell: { backgroundColor: '#422326' }, resultNoTrade: { backgroundColor: '#2b2d20' }, resultTitle: { color: '#f1f7f7', fontSize: 18, fontWeight: '900' }, resultMeta: { color: '#b7c8c8', fontSize: 11, marginTop: 3 }, json: { color: '#d6e5e8', fontFamily: 'Courier', fontSize: 10, lineHeight: 15, marginTop: 10 }
});
