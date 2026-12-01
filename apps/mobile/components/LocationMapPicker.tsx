import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { Language } from '../lib/translations';

type Coordinate = { latitude: number; longitude: number };
type ReverseAddress = {
  country: string;
  countryCode: string;
  region: string;
  city: string;
  neighborhood: string;
};
export type ConfirmedLocation = Coordinate & { address: ReverseAddress | null };

type Props = {
  language: Language;
  onLocationConfirmed: (location: ConfirmedLocation) => void | Promise<void>;
};

const MAP_HTML = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#map{height:100%;width:100%;margin:0;padding:0} .leaflet-control-attribution{font-size:10px}</style>
</head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function(){
  var map = L.map('map',{zoomControl:true}).setView([8,18],3);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  var marker = null;
  function send(latlng){
    window.ReactNativeWebView.postMessage(JSON.stringify({type:'point',latitude:latlng.lat,longitude:latlng.lng}));
  }
  function setPoint(lat,lon,zoom){
    var point=L.latLng(lat,lon);
    if(!marker){marker=L.marker(point,{draggable:true}).addTo(map);marker.on('dragend',function(e){send(e.target.getLatLng());});}
    else marker.setLatLng(point);
    map.setView(point,zoom||15);
    send(point);
  }
  map.on('click',function(e){setPoint(e.latlng.lat,e.latlng.lng,Math.max(map.getZoom(),14));});
  window.setSelectedPoint=setPoint;
  window.ReactNativeWebView.postMessage(JSON.stringify({type:'ready'}));
})();
</script></body></html>`;

export default function LocationMapPicker({ language, onLocationConfirmed }: Props) {
  const webViewRef = useRef<WebView>(null);
  const [coordinate, setCoordinate] = useState<Coordinate | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');

  const copy = language === 'fr'
    ? { gps: 'Utiliser ma position actuelle', confirm: 'Confirmer cette position', selected: 'Déplacez le repère pour corriger votre position.', permission: 'Autorisez la localisation pour utiliser le GPS.', failed: 'Position GPS indisponible. Vérifiez les paramètres de localisation.', noPoint: 'Touchez la carte pour placer le repère.', resolving: 'Identification de l’adresse…' }
    : { gps: 'Use my current location', confirm: 'Confirm this location', selected: 'Move the pin to adjust your location.', permission: 'Allow location access to use GPS.', failed: 'GPS location unavailable. Check your location settings.', noPoint: 'Tap the map to place the pin.', resolving: 'Finding address…' };

  useEffect(() => {
    if (!mapReady || !coordinate) return;
    webViewRef.current?.injectJavaScript(
      `window.setSelectedPoint(${coordinate.latitude},${coordinate.longitude},15); true;`,
    );
  }, [coordinate, mapReady]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    try {
      const payload = JSON.parse(event.nativeEvent.data) as { type?: string; latitude?: number; longitude?: number };
      if (payload.type === 'ready') setMapReady(true);
      if (payload.type === 'point' && Number.isFinite(payload.latitude) && Number.isFinite(payload.longitude)) {
        setCoordinate({ latitude: payload.latitude!, longitude: payload.longitude! });
        setMessage('');
      }
    } catch {
      setMessage(copy.failed);
    }
  }, [copy.failed]);

  const requestCurrentLocation = useCallback(async () => {
    setLocating(true);
    setMessage('');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setMessage(copy.permission);
        return;
      }
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setCoordinate({ latitude: current.coords.latitude, longitude: current.coords.longitude });
    } catch (error) {
      console.warn('Unable to read device location', error);
      setMessage(copy.failed);
    } finally {
      setLocating(false);
    }
  }, [copy.failed, copy.permission]);

  const confirmLocation = useCallback(async () => {
    if (!coordinate) {
      setMessage(copy.noPoint);
      return;
    }
    setConfirming(true);
    setMessage(copy.resolving);
    let resolvedAddress: ReverseAddress | null = null;
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${coordinate.latitude}&lon=${coordinate.longitude}`;
      const response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'Accept-Language': language === 'fr' ? 'fr' : 'en',
          'User-Agent': 'NSOMEX Connect mobile app (info@nsomex.com)',
        },
      });
      if (!response.ok) throw new Error(`Reverse geocoding failed: ${response.status}`);
      const result = await response.json() as { address?: Record<string, string> };
      const address = result.address ?? {};
      resolvedAddress = {
        country: address.country || '',
        countryCode: (address.country_code || '').toUpperCase(),
        region: address.state || address.province || address.region || '',
        city: address.city || address.town || address.village || address.municipality || address.hamlet || '',
        neighborhood: address.neighbourhood || address.suburb || address.quarter || address.city_district || '',
      };
    } catch (error) {
      console.warn('Unable to reverse geocode selected location', error);
    }

    try {
      await onLocationConfirmed({ ...coordinate, address: resolvedAddress });
      setMessage(resolvedAddress
        ? ''
        : language === 'fr'
          ? 'Coordonnées enregistrées. Sélectionnez le pays, la région et la ville manuellement.'
          : 'Coordinates captured. Please select the country, region and city manually.');
    } catch (error) {
      console.warn('Unable to apply selected location to the signup form', error);
      setMessage(language === 'fr'
        ? 'Impossible de remplir les champs. Sélectionnez le lieu manuellement.'
        : 'The location could not be matched. Please select the areas manually.');
    } finally {
      setConfirming(false);
    }
  }, [coordinate, copy.noPoint, copy.resolving, language, onLocationConfirmed]);

  return (
    <View style={styles.container}>
      <View style={styles.mapFrame}>
        <WebView
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: MAP_HTML, baseUrl: 'https://www.nsomex.com' }}
          userAgent="NSOMEXConnect/1.0 (https://www.nsomex.com; info@nsomex.com)"
          onMessage={handleMessage}
          javaScriptEnabled
          domStorageEnabled
          scrollEnabled={false}
          style={styles.map}
          accessibilityLabel={language === 'fr' ? 'Carte OpenStreetMap' : 'OpenStreetMap location map'}
        />
      </View>
      <Text style={styles.hint}>{copy.selected}</Text>
      <View style={styles.actions}>
        <Pressable style={styles.secondaryButton} onPress={() => void requestCurrentLocation()} disabled={locating || confirming}>
          {locating ? <ActivityIndicator color="#16804A" /> : <Text style={styles.secondaryText}>◎ {copy.gps}</Text>}
        </Pressable>
        <Pressable style={[styles.primaryButton, (!coordinate || confirming) && styles.disabled]} onPress={() => void confirmLocation()} disabled={!coordinate || confirming || locating}>
          {confirming ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{copy.confirm}</Text>}
        </Pressable>
      </View>
      {!!message && <Text style={styles.message}>{message}</Text>}
      <Text style={styles.attribution}>© OpenStreetMap contributors</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 12 },
  mapFrame: { height: 250, overflow: 'hidden', borderRadius: 13, borderWidth: 1, borderColor: '#DDE6DE', backgroundColor: '#EEF3EF' },
  map: { flex: 1 },
  hint: { color: '#718078', fontSize: 12, lineHeight: 18, marginTop: 8 },
  actions: { gap: 9, marginTop: 10 },
  secondaryButton: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: '#16804A', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  secondaryText: { color: '#16804A', fontSize: 13, fontWeight: '800' },
  primaryButton: { minHeight: 48, borderRadius: 10, backgroundColor: '#16804A', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  disabled: { opacity: 0.5 },
  message: { color: '#A15C13', fontSize: 12, lineHeight: 18, marginTop: 8 },
  attribution: { color: '#89958B', fontSize: 10, marginTop: 6, textAlign: 'right' },
});
