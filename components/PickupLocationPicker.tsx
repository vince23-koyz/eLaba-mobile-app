import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  PermissionsAndroid,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, type MapType } from 'react-native-maps';
import { Check, Layers, LocateFixed, MapPin, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import { formatPickupCoordinates } from '../utils/pickupAddress';
import type { PickupCoordinate } from '../utils/pickupAddress';
export type { PickupCoordinate } from '../utils/pickupAddress';

type Props = {
  selectedCoordinate: PickupCoordinate | null;
  onLocationSelected: (coordinate: PickupCoordinate) => void;
};

const INITIAL_MAP_REGION = {
  latitude: 13.420031,
  longitude: 123.41242,
  latitudeDelta: 0.008,
  longitudeDelta: 0.008,
};

const DEFAULT_MAP_ZOOM_LEVEL = 13;

const MAP_TYPE_OPTIONS: Array<{ label: string; value: MapType }> = [
  { label: 'Standard', value: 'standard' },
  { label: 'Satellite', value: 'satellite' },
  { label: 'Hybrid', value: 'hybrid' },
  { label: 'Terrain', value: 'terrain' },
];

export default function PickupLocationPicker({
  selectedCoordinate,
  onLocationSelected,
}: Props) {
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);
  const [draftCoordinate, setDraftCoordinate] = useState<PickupCoordinate | null>(null);
  const [mapInstance, setMapInstance] = useState(0);
  const [mapReady, setMapReady] = useState(false);
  const [mapType, setMapType] = useState<MapType>('standard');
  const [mapTypeMenuVisible, setMapTypeMenuVisible] = useState(false);
  const [locationEnabled, setLocationEnabled] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const mapRef = useRef<MapView | null>(null);
  const locationRequestPending = useRef(false);
  const locationTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearLocationRequest = () => {
    locationRequestPending.current = false;
    if (locationTimeout.current) {
      clearTimeout(locationTimeout.current);
      locationTimeout.current = null;
    }
    setIsLocating(false);
  };

  useEffect(() => () => {
    if (locationTimeout.current) {
      clearTimeout(locationTimeout.current);
    }
  }, []);

  const openPicker = () => {
    setDraftCoordinate(selectedCoordinate);
    setLocationError('');
    setMapTypeMenuVisible(false);
    setMapReady(false);
    setMapInstance(current => current + 1);
    setVisible(true);
  };

  const closePicker = () => {
    clearLocationRequest();
    setMapTypeMenuVisible(false);
    setVisible(false);
  };

  const selectCoordinate = (coordinate: PickupCoordinate) => {
    clearLocationRequest();
    setLocationError('');
    setDraftCoordinate(coordinate);
  };

  const handleUseCurrentLocation = async () => {
    if (Platform.OS !== 'android') {
      setLocationError('Current location is available on Android. You can still place a pin manually.');
      return;
    }

    try {
      const permissions = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
      ]);
      const permissionGranted =
        permissions[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
          PermissionsAndroid.RESULTS.GRANTED ||
        permissions[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] ===
          PermissionsAndroid.RESULTS.GRANTED;

      if (!permissionGranted) {
        setLocationError('Location permission was denied. You can still place a pin manually.');
        return;
      }

      setLocationError('');
      locationRequestPending.current = true;
      setIsLocating(true);
      setLocationEnabled(true);
      locationTimeout.current = setTimeout(() => {
        locationRequestPending.current = false;
        locationTimeout.current = null;
        setIsLocating(false);
        setLocationError('Current location is unavailable. Check GPS or place a pin manually.');
      }, 12000);
    } catch {
      setLocationError('Unable to access current location. You can still place a pin manually.');
    }
  };

  const handleUserLocationChange = (event: {
    nativeEvent: { coordinate?: PickupCoordinate };
  }) => {
    const coordinate = event.nativeEvent.coordinate;
    if (!coordinate || !locationRequestPending.current) {
      return;
    }

    clearLocationRequest();
    setLocationError('');
    setDraftCoordinate(coordinate);
    if (Platform.OS === 'android') {
      mapRef.current?.animateCamera(
        { center: coordinate, zoom: DEFAULT_MAP_ZOOM_LEVEL },
        { duration: 500 },
      );
    } else {
      mapRef.current?.animateToRegion(
        {
          ...coordinate,
          latitudeDelta: 0.008,
          longitudeDelta: 0.008,
        },
        500,
      );
    }
  };

  const handleConfirm = () => {
    if (!draftCoordinate) {
      return;
    }
    onLocationSelected(draftCoordinate);
    closePicker();
  };

  const initialRegion = draftCoordinate
    ? {
        ...draftCoordinate,
        latitudeDelta: 0.008,
        longitudeDelta: 0.008,
      }
    : INITIAL_MAP_REGION;
  const initialCamera = {
    center: draftCoordinate ?? INITIAL_MAP_REGION,
    heading: 0,
    pitch: 0,
    zoom: DEFAULT_MAP_ZOOM_LEVEL,
  };

  return (
    <>
      <TouchableOpacity
        style={styles.openButton}
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={selectedCoordinate ? 'Adjust pickup location on map' : 'Choose pickup location on map'}
      >
        <MapPin size={19} color="#2d79d1" />
        <Text style={styles.openButtonText}>
          {selectedCoordinate ? 'Adjust location on map' : 'Choose location on map'}
        </Text>
      </TouchableOpacity>
      {selectedCoordinate ? (
        <View style={styles.previewContainer}>
          {/* Avoid the native loading overlay; its async cleanup can crash after this preview unmounts. */}
          <MapView
            provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
            style={styles.previewMap}
            mapType="standard"
            region={{
              ...selectedCoordinate,
              latitudeDelta: 0.004,
              longitudeDelta: 0.004,
            }}
            scrollEnabled={false}
            zoomEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
            toolbarEnabled={false}
            moveOnMarkerPress={false}
          >
            <Marker coordinate={selectedCoordinate} />
          </MapView>
          <LinearGradient
            pointerEvents="none"
            colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.18)']}
            locations={[0, 1]}
            style={styles.previewFade}
          />
        </View>
      ) : null}
      <Modal
        visible={visible}
        animationType="slide"
        onRequestClose={closePicker}
        statusBarTranslucent
      >
        <View style={styles.modal}>
          <MapView
            key={mapInstance}
            ref={mapRef}
            provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
            style={StyleSheet.absoluteFill}
            mapType={mapType}
            initialCamera={Platform.OS === 'android' ? initialCamera : undefined}
            initialRegion={Platform.OS === 'android' ? undefined : initialRegion}
            onMapReady={() => setMapReady(true)}
            onPress={event => selectCoordinate(event.nativeEvent.coordinate)}
            onUserLocationChange={handleUserLocationChange}
            showsUserLocation={locationEnabled}
            showsMyLocationButton={false}
            showsCompass
            zoomEnabled
            scrollEnabled
            rotateEnabled
            pitchEnabled
          >
            {draftCoordinate ? (
              <Marker
                coordinate={draftCoordinate}
                draggable
                onDragEnd={event => selectCoordinate(event.nativeEvent.coordinate)}
                title="Pickup location"
                description="Drag this pin to adjust the location"
              />
            ) : null}
          </MapView>

          {!mapReady ? (
            <View style={styles.mapLoading}>
              <ActivityIndicator size="large" color="#2d79d1" />
              <Text style={styles.mapLoadingText}>Loading map...</Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[
              styles.closeButton,
              styles.closeButtonFloating,
              { top: insets.top + 6 },
            ]}
            onPress={closePicker}
            accessibilityRole="button"
            accessibilityLabel="Close map"
          >
            <X size={21} color="#26364a" />
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.mapTypeButton,
              { top: insets.top + 6 },
            ]}
            onPress={() => setMapTypeMenuVisible(current => !current)}
            accessibilityRole="button"
            accessibilityLabel="Choose map type"
            accessibilityState={{ expanded: mapTypeMenuVisible }}
          >
            <Layers size={18} color="#26364a" />
            <Text style={styles.mapTypeButtonText}>Map type</Text>
          </TouchableOpacity>
          {mapTypeMenuVisible ? (
            <View style={[styles.mapTypeMenu, { top: insets.top + 54 }]}>
              <Text style={styles.mapTypeMenuTitle}>Map type</Text>
              {MAP_TYPE_OPTIONS.map(option => (
                <TouchableOpacity
                  key={option.value}
                  style={[
                    styles.mapTypeOption,
                    mapType === option.value && styles.mapTypeOptionSelected,
                  ]}
                  onPress={() => {
                    setMapType(option.value);
                    setMapTypeMenuVisible(false);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: mapType === option.value }}
                >
                  <Text
                    style={[
                      styles.mapTypeOptionText,
                      mapType === option.value && styles.mapTypeOptionTextSelected,
                    ]}
                  >
                    {option.label}
                  </Text>
                  {mapType === option.value ? <Check size={16} color="#2563a6" /> : null}
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          <View style={[styles.controls, { bottom: Math.max(insets.bottom, 12) }]}>
            <Text style={styles.instruction}>
              {draftCoordinate
                ? 'Drag the pin or tap the map to adjust it.'
                : 'Tap the map to place a pin, or use your current location.'}
            </Text>
            <TouchableOpacity
              style={styles.currentLocationButton}
              onPress={handleUseCurrentLocation}
              disabled={isLocating}
              accessibilityRole="button"
            >
              {isLocating ? (
                <ActivityIndicator size="small" color="#2d79d1" />
              ) : (
                <LocateFixed size={18} color="#2d79d1" />
              )}
              <Text style={styles.currentLocationText}>
                {isLocating ? 'Finding location...' : 'Use current location'}
              </Text>
            </TouchableOpacity>
            {locationError ? (
              <Text style={styles.locationError} accessibilityRole="alert">
                {locationError}
              </Text>
            ) : null}
            {draftCoordinate ? (
              <Text style={styles.coordinateText}>
                Pin: {formatPickupCoordinates(draftCoordinate)}
              </Text>
            ) : null}
            <TouchableOpacity
              style={[styles.confirmButton, !draftCoordinate && styles.confirmButtonDisabled]}
              onPress={handleConfirm}
              disabled={!draftCoordinate}
              accessibilityRole="button"
            >
              <Check size={19} color="#fff" />
              <Text style={styles.confirmButtonText}>Use this location</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  openButton: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#c9def5',
    borderRadius: 12,
    backgroundColor: '#f2f8ff',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  openButtonText: { color: '#2563a6', fontSize: 14, fontWeight: '700' },
  previewContainer: {
    height: 112,
    marginTop: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#dce4ec',
    borderRadius: 12,
    backgroundColor: '#f2f8ff',
  },
  previewMap: StyleSheet.absoluteFillObject,
  previewFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 42,
  },
  modal: { flex: 1, backgroundColor: '#f5f8fc' },
  closeButtonFloating: {
    position: 'absolute',
    left: 14,
    zIndex: 4,
    elevation: 4,
  },
  closeButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: '#f1f6fc',
  },
  mapTypeButton: {
    position: 'absolute',
    right: 14,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: '#fff',
    zIndex: 4,
    elevation: 4,
  },
  mapTypeButtonText: { color: '#26364a', fontSize: 13, fontWeight: '700' },
  mapTypeMenu: {
    position: 'absolute',
    right: 14,
    width: 168,
    padding: 8,
    borderRadius: 12,
    backgroundColor: '#fff',
    zIndex: 6,
    elevation: 8,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
  },
  mapTypeMenuTitle: {
    paddingHorizontal: 9,
    paddingTop: 4,
    paddingBottom: 8,
    color: '#64748b',
    fontSize: 12,
    fontWeight: '700',
  },
  mapTypeOption: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 9,
    borderRadius: 8,
  },
  mapTypeOptionSelected: { backgroundColor: '#edf5ff' },
  mapTypeOptionText: { color: '#334155', fontSize: 13 },
  mapTypeOptionTextSelected: { color: '#2563a6', fontWeight: '700' },
  mapLoading: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.82)',
  },
  mapLoadingText: { color: '#475569', fontSize: 13, marginTop: 9 },
  controls: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#fff',
    elevation: 7,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
  },
  instruction: { color: '#475569', fontSize: 13, lineHeight: 18, marginBottom: 10 },
  currentLocationButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#c9def5',
    borderRadius: 11,
    backgroundColor: '#f8fbff',
  },
  currentLocationText: { color: '#2563a6', fontSize: 14, fontWeight: '700' },
  locationError: { color: '#b91c1c', fontSize: 12, lineHeight: 17, marginTop: 8 },
  coordinateText: { color: '#475569', fontSize: 12, marginTop: 9 },
  confirmButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
    borderRadius: 11,
    backgroundColor: '#2d79d1',
  },
  confirmButtonDisabled: { opacity: 0.5 },
  confirmButtonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
