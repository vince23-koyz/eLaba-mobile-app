import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Truck } from 'lucide-react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAlert } from '../../context/AlertContext';
import { api, API_ENDPOINTS, createLaundryRequest } from '../../config/api';
import useShopServices from '../../hook/useShopServices';
import { RootStackParamList } from '../../navigation/Navigator';
import { getApiErrorMessage } from '../../utils/getApiErrorMessage';
import PickupLocationPicker from '../../components/PickupLocationPicker';
import {
  normalizePickupCoordinate,
  parseLegacyPickupAddress,
  type PickupCoordinate,
} from '../../utils/pickupAddress';

type Props = NativeStackScreenProps<RootStackParamList, 'LaundryRequestReview'>;

type CustomerProfile = {
  customerId: string;
  name: string;
  phone: string;
  address: string;
};

type RequestAttempt = {
  idempotencyKey: string;
  bookingId?: number;
  requestPayload?: PickupRequestDetails;
};

type PickupRequestDetails = {
  pickup_address: string;
  delivery_address: string;
  pickup_latitude?: number | null;
  pickup_longitude?: number | null;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toPositiveInteger(value: unknown): number | null {
  const parsedValue = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsedValue) && parsedValue > 0 ? parsedValue : null;
}

function createIdempotencyKey() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const randomValue = Math.floor(Math.random() * 16);
    const value = character === 'x' ? randomValue : (randomValue % 4) + 8;
    return value.toString(16);
  });
}

function formatAddress(address: unknown, street: unknown, zone: unknown, barangay: unknown, city: unknown) {
  const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const streetLine = clean(street);
  const localityLine = [clean(zone), clean(barangay)].filter(Boolean).join(', ');
  const cityLine = clean(city);
  const addressLines = [streetLine, localityLine, cityLine].filter(Boolean);

  return addressLines.length > 0 ? addressLines.join('\n') : clean(address);
}

export default function LaundryRequestReviewScreen({ navigation, route }: Props) {
  const { booking_type, shop_id, shop_name, shop_logo } = route.params;
  const { showAlert } = useAlert();
  const insets = useSafeAreaInsets();
  const scrollY = useRef(new Animated.Value(0)).current;
  const submitLoadingRotation = useRef(new Animated.Value(0)).current;
  const [compactHeaderVisible, setCompactHeaderVisible] = useState(false);
  const { services, loading: servicesLoading, error: servicesError, refresh: refreshServices } =
    useShopServices(shop_id);
  const activeServices = services.filter(service =>
    Number(service.status) === 1 || String(service.status || '').toLowerCase() === 'active',
  );
  const selectableServices = activeServices.filter(
    service => toPositiveInteger(service.service_id) !== null,
  );
  const [profile, setProfile] = useState<CustomerProfile>({
    customerId: '',
    name: '',
    phone: '',
    address: '',
  });
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileAddressError, setProfileAddressError] = useState('');
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupCoordinate, setPickupCoordinate] = useState<PickupCoordinate | null>(null);
  const [attemptLoaded, setAttemptLoaded] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [createdBookingId, setCreatedBookingId] = useState<number | null>(null);
  const submittingRef = useRef(false);
  const returningHomeRef = useRef(false);
  const hasValidSelectedService =
    Number.isSafeInteger(selectedServiceId) && (selectedServiceId ?? 0) > 0;
  const hasValidPickupCoordinate =
    normalizePickupCoordinate(pickupCoordinate?.latitude, pickupCoordinate?.longitude) !== null;
  const pickupAddressTooLong = pickupAddress.trim().length > 255;

  const attemptStorageKey = useMemo(
    () => `laundryRequestAttempt:${profile.customerId || 'unknown'}:${shop_id}:${booking_type}:${selectedServiceId ?? 'unselected'}`,
    [booking_type, profile.customerId, selectedServiceId, shop_id],
  );

  useEffect(() => {
    if (!isSubmitting) {
      submitLoadingRotation.setValue(0);
      return undefined;
    }

    const animation = Animated.loop(
      Animated.timing(submitLoadingRotation, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [isSubmitting, submitLoadingRotation]);

  useEffect(() => {
    let active = true;

    const loadProfile = async () => {
      let savedAddress = '';
      try {
        const values = await AsyncStorage.multiGet([
          'customerId',
          'customerName',
          'customerLastName',
          'customerPhone',
          'customerAddress',
          'customerStreet',
          'customerZone',
          'customerBarangay',
          'customerCity',
        ]);
        const profileValues = Object.fromEntries(values);
        savedAddress = formatAddress(
          profileValues.customerAddress,
          profileValues.customerStreet,
          profileValues.customerZone,
          profileValues.customerBarangay,
          profileValues.customerCity,
        );

        if (active) {
          setProfile({
            customerId: profileValues.customerId || '',
            name: [profileValues.customerName, profileValues.customerLastName]
              .filter(Boolean)
              .join(' ')
              .trim(),
            phone: profileValues.customerPhone || '',
            address: savedAddress,
          });
          setPickupAddress(current => current || savedAddress);
        }

        const customerId = profileValues.customerId;
        if (!customerId) {
          if (active && !savedAddress) {
            setProfileAddressError('Unable to load your address. Please check My Profile.');
          }
          return;
        }

        const response = await api.get(API_ENDPOINTS.CUSTOMERS.BY_ID(customerId));
        const customer = response.data;
        const address = formatAddress(
          customer.address,
          customer.street,
          customer.zone,
          customer.barangay,
          customer.city,
        ) || savedAddress;

        if (active) {
          setProfile({
            customerId: String(customer.customer_id || customerId),
            name: [customer.first_name, customer.last_name]
              .filter((part: unknown): part is string => typeof part === 'string' && part.trim().length > 0)
              .join(' ')
              .trim() || [profileValues.customerName, profileValues.customerLastName]
                .filter(Boolean)
                .join(' ')
                .trim(),
            phone: customer.phone_number || profileValues.customerPhone || '',
            address,
          });
          setPickupAddress(current => current === savedAddress || !current ? address : current);
          if (!address) {
            setProfileAddressError('Unable to load your address. Please check My Profile.');
          }
        }
      } catch {
        if (active && !savedAddress) {
          setProfileAddressError('Unable to load your address. Please check My Profile.');
        }
      } finally {
        if (active) {
          setProfileLoading(false);
        }
      }
    };

    loadProfile();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setAttemptLoaded(false);

    const loadPreviousAttempt = async () => {
      try {
        const storedAttempt = await AsyncStorage.getItem(attemptStorageKey);
        if (!storedAttempt) {
          return;
        }

        let attempt: RequestAttempt;
        try {
          attempt = JSON.parse(storedAttempt) as RequestAttempt;
        } catch {
          await AsyncStorage.removeItem(attemptStorageKey);
          return;
        }
        if (
          !attempt ||
          typeof attempt.idempotencyKey !== 'string' ||
          !UUID_PATTERN.test(attempt.idempotencyKey)
        ) {
          return;
        }

        if (Number.isSafeInteger(attempt.bookingId) && Number(attempt.bookingId) > 0) {
          await AsyncStorage.removeItem(attemptStorageKey);
          return;
        }

        if (active && attempt.requestPayload) {
          const savedAddress =
            attempt.requestPayload.pickup_address || attempt.requestPayload.delivery_address;
          const parsedAddress = parseLegacyPickupAddress(savedAddress);
          setPickupAddress(parsedAddress.address);
        }
      } catch {
        if (active) {
          setErrorMessage('Unable to restore the previous request attempt. Please try again.');
        }
      } finally {
        if (active) {
          setAttemptLoaded(true);
        }
      }
    };

    loadPreviousAttempt();
    return () => {
      active = false;
    };
  }, [attemptStorageKey, booking_type]);

  const handleSubmit = async () => {
    if (submittingRef.current || createdBookingId !== null) {
      return;
    }
    const serviceId = toPositiveInteger(selectedServiceId);
    if (serviceId === null) {
      setErrorMessage('Please select a laundry service before submitting your request.');
      return;
    }
    if (booking_type === 'Pick up' && !pickupAddress.trim()) {
      setErrorMessage('Enter the pickup and delivery address.');
      return;
    }
    if (booking_type === 'Pick up' && !hasValidPickupCoordinate) {
      setErrorMessage('Pin your pickup location on the map before submitting.');
      return;
    }
    if (booking_type === 'Pick up' && pickupAddressTooLong) {
      setErrorMessage('Shorten the pickup address. The selected pin is saved separately.');
      return;
    }
    const pickupDetails = booking_type === 'Pick up'
      ? {
          pickup_address: pickupAddress.trim(),
          delivery_address: pickupAddress.trim(),
          pickup_latitude: pickupCoordinate?.latitude ?? null,
          pickup_longitude: pickupCoordinate?.longitude ?? null,
        }
      : undefined;

    submittingRef.current = true;
    setIsSubmitting(true);
    setErrorMessage('');

    try {
      const currentAttempt = await AsyncStorage.getItem(attemptStorageKey);
      let attempt: RequestAttempt | null = null;
      if (currentAttempt) {
        try {
          attempt = JSON.parse(currentAttempt) as RequestAttempt;
          if (Number.isSafeInteger(attempt.bookingId) && Number(attempt.bookingId) > 0) {
            attempt = null;
          }
          const previousPickupDetails = attempt?.requestPayload
            ? (() => {
                const previousPickupAddress = parseLegacyPickupAddress(
                  attempt.requestPayload.pickup_address || '',
                );
                const previousDeliveryAddress = parseLegacyPickupAddress(
                  attempt.requestPayload.delivery_address || '',
                );
                const previousCoordinate = normalizePickupCoordinate(
                  attempt.requestPayload.pickup_latitude,
                  attempt.requestPayload.pickup_longitude,
                ) || previousPickupAddress.coordinate || previousDeliveryAddress.coordinate;
                return {
                  pickup_address: previousPickupAddress.address || previousDeliveryAddress.address,
                  delivery_address: previousDeliveryAddress.address || previousPickupAddress.address,
                  pickup_latitude: previousCoordinate?.latitude ?? null,
                  pickup_longitude: previousCoordinate?.longitude ?? null,
                };
              })()
            : null;
          if (attempt && JSON.stringify(previousPickupDetails) !== JSON.stringify(pickupDetails || null)) {
            attempt = null;
          }
        } catch {
          await AsyncStorage.removeItem(attemptStorageKey);
        }
      }

      if (!attempt || !UUID_PATTERN.test(attempt.idempotencyKey)) {
        attempt = { idempotencyKey: createIdempotencyKey() };
      }
      attempt.requestPayload = pickupDetails;
      await AsyncStorage.setItem(attemptStorageKey, JSON.stringify(attempt));

      const response = await createLaundryRequest(
        {
          booking_type,
          shop_id,
          service_id: serviceId,
          ...pickupDetails,
        },
        attempt.idempotencyKey,
      );
      const bookingId = Number(response.data?.booking_id);
      if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
        throw new Error('The server did not return a valid request number. Please retry.');
      }

      try {
        await AsyncStorage.removeItem(attemptStorageKey);
      } catch {
        console.warn('Unable to clear the completed laundry request attempt.');
        try {
          await AsyncStorage.setItem(attemptStorageKey, JSON.stringify({ ...attempt, bookingId }));
        } catch {
          console.warn('Unable to mark the completed laundry request attempt.');
        }
      }
      setCreatedBookingId(bookingId);
      showAlert(
        'Request submitted',
        `Request #${bookingId} has been submitted. Please wait for a notification from the shop or check My Bookings for updates.`,
        [
          {
            text: 'Go to Home',
            primary: true,
            onPress: () => {
              void handleReturnHome();
            },
          },
        ],
        'success',
      );
    } catch (error: unknown) {
      const isUnauthorized =
        (typeof error === 'object' &&
          error !== null &&
          'response' in error &&
          (error as { response?: { status?: number } }).response?.status === 401) ||
        (error instanceof Error && error.message.toLowerCase().includes('sign in again'));

      const message = isUnauthorized
        ? 'Your login has expired. Please sign in again before submitting a laundry request.'
        : getApiErrorMessage(error, 'Unable to submit your laundry request. Please try again.');
      setErrorMessage(message);

      if (isUnauthorized) {
        try {
          await AsyncStorage.multiRemove(['customerAuthToken', 'customerRefreshToken']);
        } catch {
          console.warn('Unable to clear the expired customer session token.');
        }
        showAlert(
          'Sign in again',
          message,
          [
            { text: 'Not now', style: 'cancel' },
            {
              text: 'Log in',
              primary: true,
              onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Login' }] }),
            },
          ],
          'warning',
        );
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleReturnHome = useCallback(async () => {
    if (returningHomeRef.current) {
      return;
    }
    returningHomeRef.current = true;

    try {
      await AsyncStorage.removeItem(attemptStorageKey);
    } catch {
      console.warn('Unable to clear the completed laundry request attempt.');
    } finally {
      navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
    }
  }, [attemptStorageKey, navigation]);

  const requestTypeLabel = booking_type === 'Pick up' ? 'Pickup' : 'Walk-in';
  const footerHint = booking_type === 'Pick up' && !pickupAddress.trim()
      ? 'Add the pickup and delivery address to continue.'
      : booking_type === 'Pick up' && pickupAddressTooLong
        ? 'Shorten the pickup address. The selected pin is saved separately.'
        : booking_type === 'Pick up' && !hasValidPickupCoordinate
          ? 'Pin your pickup location on the map to continue.'
      : !hasValidSelectedService
        ? 'Select a service to continue.'
        : null;
  const isSubmitDisabled =
    isSubmitting ||
    !attemptLoaded ||
    profileLoading ||
    servicesLoading ||
    !hasValidSelectedService ||
    (booking_type === 'Pick up' &&
      (pickupAddressTooLong || !hasValidPickupCoordinate || !pickupAddress.trim()));
  const bannerOpacity = scrollY.interpolate({
    inputRange: [0, 150],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const bannerTranslateY = scrollY.interpolate({
    inputRange: [0, 150],
    outputRange: [0, -28],
    extrapolate: 'clamp',
  });
  return (
    <View style={styles.container}>
      <Animated.ScrollView
        contentContainerStyle={styles.content}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          {
            useNativeDriver: true,
            listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
              const shouldShowHeader = event.nativeEvent.contentOffset.y >= 150;
              setCompactHeaderVisible(current =>
                current === shouldShowHeader ? current : shouldShowHeader,
              );
            },
          },
        )}
        scrollEventThrottle={16}
      >
        <Animated.View
          style={[
            styles.shopBanner,
            {
              height: 260 + insets.top,
              opacity: bannerOpacity,
              transform: [{ translateY: bannerTranslateY }],
            },
          ]}
        >
          {shop_logo ? (
            <Image source={{ uri: shop_logo }} style={styles.shopBannerImage} resizeMode="cover" />
          ) : (
            <LinearGradient
              colors={['#78e4d7', '#2d79d1']}
              style={styles.shopBannerFallback}
            />
          )}
          <LinearGradient
            colors={['transparent', 'rgba(15, 23, 42, 0.82)']}
            style={styles.shopBannerShade}
          />
          <View style={[styles.shopBannerTopBar, { paddingTop: insets.top + 8 }]}>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.backButton}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={8}
            >
              <Image
                source={require('../../assets/img/icon/back.png')}
                style={styles.backIcon}
                accessibilityLabel="Back"
              />
            </TouchableOpacity>
            <Text numberOfLines={1} style={styles.headerTitle}>Laundry Request</Text>
          </View>
          <View style={styles.shopBannerDetails}>
            <Text numberOfLines={2} style={styles.shopBannerName}>{shop_name}</Text>
            <View style={styles.requestTypeBadge}>
              {booking_type === 'Pick up' ? (
                <Truck color="#167c72" size={17} strokeWidth={2.2} />
              ) : (
                <Image
                  source={require('../../assets/img/icon/walk-in.png')}
                  style={styles.walkingIcon}
                  accessibilityLabel="Walk-in"
                />
              )}
              <Text style={styles.requestTypeText}>{requestTypeLabel}</Text>
            </View>
          </View>
        </Animated.View>

        <View style={styles.card}>
          <View style={styles.profileHeader}>
            <Text style={styles.sectionTitle}>Customer Information</Text>
            <TouchableOpacity
              onPress={() => navigation.navigate('MyProfile')}
              style={styles.editButton}
              accessibilityRole="button"
            >
              <Text style={styles.editLink}>Edit profile</Text>
            </TouchableOpacity>
          </View>
          {profileLoading ? (
            <ActivityIndicator color="#2d79d1" style={styles.profileLoader} />
          ) : (
            <View style={styles.profileDetails}>
              <View style={styles.profileField}>
                <Text style={styles.profileFieldLabel}>Full name</Text>
                <TextInput
                  value={profile.name}
                  placeholder="Not provided"
                  placeholderTextColor="#94a3b8"
                  style={styles.profileInput}
                  editable={false}
                  accessibilityLabel="Full name"
                />
              </View>
              <View style={styles.profileField}>
                <Text style={styles.profileFieldLabel}>Phone number</Text>
                <TextInput
                  value={profile.phone}
                  placeholder="Not provided"
                  placeholderTextColor="#94a3b8"
                  style={styles.profileInput}
                  editable={false}
                  keyboardType="phone-pad"
                  accessibilityLabel="Phone number"
                />
              </View>
              {booking_type !== 'Pick up' ? (
                <View style={styles.profileField}>
                  <Text style={styles.profileFieldLabel}>Address</Text>
                  <TextInput
                    value={profile.address}
                    placeholder={profileAddressError || 'Not provided'}
                    placeholderTextColor="#94a3b8"
                    style={[styles.profileInput, styles.profileAddressInput]}
                    editable={false}
                    multiline
                    textAlignVertical="top"
                    accessibilityLabel="Address"
                  />
                </View>
              ) : null}
            </View>
          )}
          {booking_type === 'Pick up' ? (
            <View style={styles.profileField}>
              <Text style={styles.profileFieldLabel}>Pickup and delivery address</Text>
              <TextInput
                value={pickupAddress}
                onChangeText={setPickupAddress}
                placeholder="Street, barangay, city"
                placeholderTextColor="#94a3b8"
                style={[styles.requestInput, styles.addressInput]}
                multiline
                maxLength={255}
                editable={createdBookingId === null && !isSubmitting}
                textAlignVertical="top"
                accessibilityLabel="Pickup and delivery address"
              />
              <PickupLocationPicker
                selectedCoordinate={pickupCoordinate}
                onLocationSelected={setPickupCoordinate}
              />
              {pickupAddressTooLong ? (
                <Text style={styles.locationAddressError} accessibilityRole="alert">
                  The address must be 255 characters or fewer. Shorten it to continue.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Service</Text>
          {servicesLoading ? (
            <ActivityIndicator color="#2d79d1" style={styles.profileLoader} />
          ) : servicesError ? (
            <View style={styles.servicesError}>
              <Text style={styles.servicesErrorText}>{servicesError}</Text>
              <TouchableOpacity onPress={() => void refreshServices()} style={styles.retryServicesButton}>
                <Text style={styles.retryServicesText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : selectableServices.length === 0 ? (
            <Text style={styles.noServicesText}>This shop has no active services available right now.</Text>
          ) : (
            <View style={styles.serviceOptions}>
              {selectableServices.map(service => {
                const serviceId = toPositiveInteger(service.service_id);
                if (serviceId === null) {
                  return null;
                }
                const isSelected = selectedServiceId === serviceId;
                return (
                  <TouchableOpacity
                    key={service.service_id}
                    style={[styles.serviceOption, isSelected && styles.serviceOptionSelected]}
                    onPress={() => {
                      setSelectedServiceId(serviceId);
                      setAttemptLoaded(false);
                      setErrorMessage('');
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <View style={styles.serviceOptionCopy}>
                      <Text style={styles.serviceOptionName}>{service.offers}</Text>
                      {service.description ? (
                        <Text style={styles.serviceOptionDescription}>{service.description}</Text>
                      ) : null}
                    </View>
                    <View style={[styles.radioOuter, isSelected && styles.radioOuterSelected]}>
                      {isSelected ? <View style={styles.radioInner} /> : null}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

      </Animated.ScrollView>

      <Animated.View
        pointerEvents={compactHeaderVisible ? 'auto' : 'none'}
        accessibilityElementsHidden={!compactHeaderVisible}
        importantForAccessibility={compactHeaderVisible ? 'auto' : 'no-hide-descendants'}
        style={[
          styles.compactHeader,
          {
            paddingTop: insets.top,
            height: 56 + insets.top,
            opacity: scrollY.interpolate({
              inputRange: [110, 170],
              outputRange: [0, 1],
              extrapolate: 'clamp',
            }),
            transform: [{
              translateY: scrollY.interpolate({
                inputRange: [110, 170],
                outputRange: [-12, 0],
                extrapolate: 'clamp',
              }),
            }],
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.compactBackButton}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={8}
        >
          <ChevronLeft size={26} color="#1e293b" />
        </TouchableOpacity>
        <Text numberOfLines={1} style={styles.compactHeaderTitle}>Laundry Request</Text>
      </Animated.View>

      {createdBookingId === null ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          {footerHint ? <Text style={styles.footerHint}>{footerHint}</Text> : null}
          <TouchableOpacity
            style={[
              styles.submitButton,
              isSubmitDisabled && styles.disabledButton,
            ]}
            onPress={handleSubmit}
            disabled={isSubmitDisabled}
            activeOpacity={0.85}
          >
            <Text style={styles.submitButtonText}>
              {errorMessage ? 'Retry Request' : 'Submit Laundry Request'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Modal
        visible={isSubmitting}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => undefined}
      >
        <View style={styles.loadingBackdrop}>
          <View style={styles.loadingCard} accessibilityRole="progressbar">
            <Animated.View
              style={[
                styles.loadingSpinner,
                {
                  transform: [{
                    rotate: submitLoadingRotation.interpolate({
                      inputRange: [0, 1],
                      outputRange: ['0deg', '360deg'],
                    }),
                  }],
                },
              ]}
            />
            <Text style={styles.loadingTitle}>Submitting your request</Text>
            <Text style={styles.loadingMessage}>Please wait while we send it to the shop.</Text>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f8fc' },
  compactHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    elevation: 8,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    backgroundColor: '#fff',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5eaf0',
  },
  compactBackButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactHeaderTitle: {
    flex: 1,
    marginLeft: 8,
    color: '#1e293b',
    fontSize: 17,
    fontWeight: '700',
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
  },
  backIcon: { width: 25, height: 25, resizeMode: 'contain' },
  headerTitle: { color: '#fff', fontSize: 18, fontWeight: '700', flex: 1, marginLeft: 12 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#edf2f7',
    elevation: 1,
  },
  shopBanner: {
    marginHorizontal: -16,
    marginBottom: 14,
    overflow: 'hidden',
    backgroundColor: '#d8e6f4',
  },
  shopBannerImage: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  shopBannerFallback: { ...StyleSheet.absoluteFillObject },
  shopBannerShade: { ...StyleSheet.absoluteFillObject },
  shopBannerTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  shopBannerDetails: { position: 'absolute', left: 18, right: 18, bottom: 18, alignItems: 'flex-start' },
  shopBannerName: { color: '#fff', fontSize: 22, lineHeight: 28, fontWeight: '700', marginBottom: 10 },
  requestTypeBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#eaf8f5',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 13,
  },
  walkingIcon: { width: 20, height: 20, resizeMode: 'contain' },
  requestTypeText: { color: '#167c72', fontSize: 13, fontWeight: '700', marginLeft: 7 },
  sectionTitle: { color: '#1e293b', fontSize: 17, fontWeight: '700' },
  serviceOptions: { marginTop: 14, gap: 10 },
  serviceOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e5eaf0',
    borderRadius: 14,
    padding: 14,
    backgroundColor: '#fff',
  },
  serviceOptionSelected: {
    borderColor: '#2d79d1',
    backgroundColor: '#f2f8ff',
  },
  serviceOptionCopy: { flex: 1, paddingRight: 12 },
  serviceOptionName: { color: '#26364a', fontSize: 15, fontWeight: '700' },
  serviceOptionDescription: { color: '#64748b', fontSize: 12, lineHeight: 17, marginTop: 4 },
  radioOuter: {
    width: 21,
    height: 21,
    borderWidth: 2,
    borderColor: '#cbd5e1',
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: { borderColor: '#2d79d1' },
  radioInner: { width: 11, height: 11, borderRadius: 6, backgroundColor: '#2d79d1' },
  servicesError: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#fff7ed',
  },
  servicesErrorText: { color: '#9a3412', fontSize: 13, lineHeight: 18 },
  retryServicesButton: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 5, paddingRight: 12 },
  retryServicesText: { color: '#2563eb', fontWeight: '700', fontSize: 13 },
  noServicesText: { color: '#64748b', fontSize: 13, lineHeight: 19, marginTop: 14 },
  fieldLabel: { color: '#475569', fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 7 },
  requestInput: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#dce4ec',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#26364a',
    fontSize: 14,
    backgroundColor: '#fff',
  },
  addressInput: { minHeight: 76, marginBottom: 12 },
  label: { color: '#77879a', fontSize: 12, marginBottom: 3 },
  value: { color: '#26364a', fontSize: 14, lineHeight: 20, fontWeight: '600' },
  profileHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
  },
  editButton: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#f1f6fc',
  },
  editLink: { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  profileLoader: { marginVertical: 20 },
  profileDetails: { marginTop: 2, gap: 2 },
  profileField: { marginBottom: 12 },
  profileFieldLabel: { color: '#64748b', fontSize: 12, fontWeight: '600', marginBottom: 6 },
  locationAddressError: { color: '#b91c1c', fontSize: 12, lineHeight: 17, marginTop: 7 },
  profileInput: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#dce4ec',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#26364a',
    fontSize: 14,
    backgroundColor: '#f8fafc',
  },
  profileAddressInput: { minHeight: 76 },
  errorText: {
    color: '#b91c1c',
    backgroundColor: '#fef2f2',
    padding: 12,
    borderRadius: 10,
    marginBottom: 14,
    lineHeight: 20,
  },
  footer: {
    backgroundColor: '#fff',
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#dbe4ee',
    elevation: 10,
    shadowColor: '#17324d',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  footerHint: {
    color: '#64748b',
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginBottom: 10,
  },
  submitButton: {
    minHeight: 54,
    backgroundColor: '#2d79d1',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    shadowColor: '#2d79d1',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    elevation: 3,
  },
  disabledButton: { opacity: 0.6 },
  submitButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  loadingBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.38)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingCard: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 28,
    elevation: 8,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
  },
  loadingSpinner: {
    width: 46,
    height: 46,
    borderWidth: 4,
    borderRadius: 23,
    borderColor: '#dbeafe',
    borderTopColor: '#2d79d1',
    borderRightColor: '#2d79d1',
    marginBottom: 18,
  },
  loadingTitle: {
    color: '#1e293b',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  loadingMessage: {
    color: '#64748b',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
    textAlign: 'center',
  },
});
