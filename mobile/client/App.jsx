import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Modal, Pressable, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PORTAL_HOME, classifyNavigation, invitationUrl } from './navigation.mjs';

export default function App() {
  const web = useRef(null);
  const [source, setSource] = useState(PORTAL_HOME);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const externalPrompt = useRef(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => sub.remove();
  }, []);

  const navigate = (url) => { setFailed(false); setLoading(true); setSource(url); setVersion(v => v + 1); };
  const confirmExternal = (url, kind) => {
    if (externalPrompt.current) return;
    externalPrompt.current = true;
    const clear = () => { externalPrompt.current = false; };
    Alert.alert(kind === 'payment' ? 'Open secure payment page?' : 'Open document in browser?',
      kind === 'payment' ? 'Continue to the payment provider in your browser. Return to Mio and refresh after payment.' :
      'Your browser may save a copy of this confidential document. Open it only on a device you trust.',
      [{text:'Cancel',style:'cancel',onPress:clear},{text:'Continue',onPress:() => {
        clear();
        Linking.openURL(url).catch(() => Alert.alert('Unable to open link','Please try again in the client portal.'));
      }}],{cancelable:true,onDismiss:clear});
  };
  const allowNavigation = ({url, isTopFrame}) => {
    const kind = classifyNavigation(url);
    if (kind === 'internal') return true;
    if (isTopFrame === false && kind === 'document') return true;
    if (isTopFrame !== false && (kind === 'payment' || kind === 'document')) confirmExternal(url, kind);
    return false;
  };

  const resetPortal = () => Alert.alert('Return to portal sign-in?', 'Any unsaved changes on the current page may be lost. This does not sign you out; use Sign out inside Mio to end your session.', [
    {text:'Cancel',style:'cancel'}, {text:'Continue',onPress:() => navigate(PORTAL_HOME)}
  ]);
  const acceptLink = () => {
    const url = invitationUrl(link);
    if (!url) { setLinkError('Paste the full invitation or reset link from Beveridge Law Firm.'); return; }
    Alert.alert('Open secure link?', 'Any unsaved changes on the current page may be lost.', [
      {text:'Cancel',style:'cancel'}, {text:'Open',onPress:() => {
        setLink(''); setLinkError(''); setLinkOpen(false); navigate(url);
      }}
    ]);
  };

  return (
    <SafeAreaView style={styles.shell}>
      <StatusBar barStyle="light-content" backgroundColor="#15344d" />
      <View style={styles.header}>
        <View style={styles.brand}><Text style={styles.name}>mio<Text style={styles.dot}>.</Text></Text><Text style={styles.subtitle}>CLIENT PORTAL</Text></View>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" onPress={resetPortal} style={styles.headerButton}><Text style={styles.headerText}>Portal</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => {setLink('');setLinkError('');setLinkOpen(true);}} style={styles.headerButton}><Text style={styles.headerText}>Open link</Text></Pressable>
        </View>
      </View>
      <View style={styles.content}>
        <WebView key={version} ref={web} source={{uri:source}} originWhitelist={['*']}
          onShouldStartLoadWithRequest={allowNavigation}
          onOpenWindow={({nativeEvent}) => { const kind=classifyNavigation(nativeEvent.targetUrl); if (kind==='payment'||kind==='document') confirmExternal(nativeEvent.targetUrl,kind); }}
          onLoadStart={() => setLoading(true)}
          onLoadEnd={() => setLoading(false)}
          onError={() => {setFailed(true);setLoading(false);}}
          onHttpError={({nativeEvent}) => {if (nativeEvent.statusCode >= 500 && classifyNavigation(nativeEvent.url)==='internal') {setFailed(true);setLoading(false);}}}
          javaScriptEnabled domStorageEnabled cacheEnabled={false} cacheMode="LOAD_NO_CACHE"
          thirdPartyCookiesEnabled={false} sharedCookiesEnabled={false} mixedContentMode="never"
          allowFileAccess={false} allowUniversalAccessFromFileURLs={false} allowFileAccessFromFileURLs={false}
          setSupportMultipleWindows={true} javaScriptCanOpenWindowsAutomatically={false}
          style={styles.web} />
        {loading&&!failed&&<View style={styles.loading} pointerEvents="none"><ActivityIndicator color="#206a88"/><Text style={styles.loadingText}>Opening Mio…</Text></View>}
        {failed&&<View style={styles.errorScreen}><Text style={styles.title}>Portal unavailable</Text><Text style={styles.body}>Check your connection and try again.</Text><Pressable accessibilityRole="button" style={styles.primary} onPress={() => navigate(PORTAL_HOME)}><Text style={styles.primaryText}>Try again</Text></Pressable></View>}
      </View>
      <Modal visible={linkOpen} animationType="slide" onRequestClose={()=>{setLink('');setLinkOpen(false);}}>
        <SafeAreaView style={styles.modal}>
          <Text style={styles.title}>Open your invitation or reset link</Text>
          <Text style={styles.body}>Copy the link from the firm’s email and paste it here. It is used only to open your portal.</Text>
          <TextInput accessibilityLabel="Invitation or password reset link" style={styles.input} value={link} onChangeText={v=>{setLink(v);setLinkError('');}} autoCapitalize="none" autoCorrect={false} keyboardType="url" secureTextEntry placeholder="Paste full link" />
          {linkError?<Text accessibilityRole="alert" style={styles.error}>{linkError}</Text>:null}
          <Pressable style={styles.primary} accessibilityRole="button" onPress={acceptLink}><Text style={styles.primaryText}>Open secure link</Text></Pressable>
          <Pressable style={styles.secondary} accessibilityRole="button" onPress={()=>{setLink('');setLinkOpen(false);}}><Text style={styles.secondaryText}>Cancel</Text></Pressable>
        </SafeAreaView>
      </Modal>
      {!active&&<View style={styles.privacy}><Text style={styles.name}>mio.</Text><Text style={styles.headerText}>Client portal</Text></View>}
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  shell:{flex:1,backgroundColor:'#15344d'}, header:{minHeight:64,paddingHorizontal:16,paddingVertical:8,flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  brand:{flexShrink:1}, name:{color:'#fff',fontSize:29,fontWeight:'800',letterSpacing:-1},dot:{color:'#e5b85a'},subtitle:{color:'#bdd0dd',fontSize:10,fontWeight:'700',letterSpacing:1},
  headerActions:{flexDirection:'row',gap:4},headerButton:{padding:12,minHeight:44,justifyContent:'center'},headerText:{color:'#fff',fontSize:14,fontWeight:'600'},
  content:{flex:1,backgroundColor:'#eef2f6'},web:{flex:1,backgroundColor:'#eef2f6'}, loading:{position:'absolute',top:8,alignSelf:'center',padding:10,borderRadius:9,backgroundColor:'#fff',flexDirection:'row',gap:8},loadingText:{color:'#15344d'},
  errorScreen:{...StyleSheet.absoluteFillObject,padding:24,justifyContent:'center',backgroundColor:'#eef2f6'},modal:{flex:1,padding:24,justifyContent:'center',backgroundColor:'#f5f8fb'},
  title:{color:'#15344d',fontSize:23,fontWeight:'700',marginBottom:14},body:{color:'#395269',fontSize:16,lineHeight:24,marginBottom:20},
  input:{backgroundColor:'#fff',padding:14,borderWidth:1,borderColor:'#9aafc2',borderRadius:8,fontSize:16,color:'#172b40',marginBottom:12},
  primary:{padding:15,backgroundColor:'#206a88',borderRadius:8,alignItems:'center',marginTop:10},primaryText:{color:'#fff',fontWeight:'700',fontSize:16},
  secondary:{padding:15,alignItems:'center'},secondaryText:{color:'#206a88',fontWeight:'600',fontSize:16},error:{color:'#a22424',marginBottom:8},
  privacy:{...StyleSheet.absoluteFillObject,backgroundColor:'#15344d',alignItems:'center',justifyContent:'center'}
});
