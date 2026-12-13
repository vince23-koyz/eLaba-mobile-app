import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  ActivityIndicator,
  Easing,
  Image,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Banknote,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Clock3,
  MessageCircle,
  PackageCheck,
  Smartphone,
  Truck,
  WashingMachine,
} from 'lucide-react-native';
import LinearGradient from 'react-native-linear-gradient';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/Navigator';
import { api, API_CONFIG, API_ENDPOINTS, selectLaundryRequestPaymentMethod } from '../config/api';
import { useAlert } from '../context/AlertContext';
import paymongoService from '../services/paymongoService';
import { WebView } from 'react-native-webview';
import socketService from '../services/socketService';
import { useUserData } from '../hook/useUserData';
import Icons from '../components/Icons';
import { normalizePickupCoordinate, parseLegacyPickupAddress } from '../utils/pickupAddress';

type Props =
  | NativeStackScreenProps<RootStackParamList, 'PickupBookingDetails'>
  | NativeStackScreenProps<RootStackParamList, 'DeliveryBookingDetails'>;

type Booking = {
  booking_id: number;
  shop_id: number;
  booking_type: string;
  booking_date: string;
  pickup_date?: string;
  created_at?: string;
  booking_status: string;
  delivery_status?: string;
  estimated_pickup_time?: string;
  pickup_time?: string | null;
  estimated_delivery_time?: string;
  delivery_time?: string | null;
  requested_pickup_address?: string;
  requested_pickup_latitude?: number | string | null;
  requested_pickup_longitude?: number | string | null;
  requested_delivery_address?: string;
  total_amount: number | null;
  estimated_weight_kg?: number | null;
  customer_id: number;
  shop_name: string;
  shop_admin_id?: number | string | null;
  shop_logo?: string | null;
  service_name?: string;
  price_confirmation_status?: string | null;
  payment_method?: string;
  payment_status?: string;
};

type PickupStatus = 'pending' | 'out_for_pickup' | 'picked_up' | 'at_shop';

const laundryProgressSteps = [
  { key: 'pending', label: 'Pending', icon: Clock3 },
  { key: 'confirmed', label: 'Confirmed', icon: BadgeCheck },
  { key: 'processing', label: 'Processing', icon: WashingMachine },
  { key: 'completed', label: 'Completed', icon: CircleCheck },
];

const pickupSteps: Array<{ key: PickupStatus; label: string }> = [
  { key: 'pending', label: 'Requested' },
  { key: 'out_for_pickup', label: 'On the way' },
  { key: 'picked_up', label: 'Picked up' },
  { key: 'at_shop', label: 'At shop' },
];

const deliverySteps = [
  { key: 'ready_for_delivery', label: 'Ready' },
  { key: 'out_for_delivery', label: 'On the way' },
  { key: 'delivered', label: 'Delivered' },
];

const paidStatuses = ['paid', 'success', 'succeeded', 'completed'];
const cancelledStatuses = ['cancelled', 'canceled', 'declined', 'rejected'];

const normalizeLaundryStatus = (value?: string) => {
  const status = (value || '').toLowerCase();
  if (
    status.includes('cancel') ||
    status.includes('declin') ||
    status.includes('reject')
  ) {
    return 'cancelled';
  }
  if (status.includes('complete') || status === 'delivered') {
    return 'completed';
  }
  if (
    status.includes('progress') ||
    status.includes('process') ||
    status === 'ready_for_delivery' ||
    status === 'out_for_delivery'
  ) {
    return 'processing';
  }
  if (status.includes('confirm') || status.includes('accept')) {
    return 'confirmed';
  }
  return 'pending';
};

const normalizePickupStatus = (value?: string): PickupStatus => {
  const status = (value || '').toLowerCase().replace(/ /g, '_');
  if (status.includes('out_for_pickup') || status.includes('pickup_scheduled')) {
    return 'out_for_pickup';
  }
  if (status.includes('picked_up')) {
    return 'picked_up';
  }
  if (['at_shop', 'ready_for_delivery', 'out_for_delivery', 'delivered'].includes(status)) {
    return 'at_shop';
  }
  return 'pending';
};

const normalizeDeliveryStatus = (value?: string) => {
  const status = (value || '').toLowerCase().replace(/ /g, '_');
  if (status === 'cancelled' || status === 'canceled') {
    return 'cancelled';
  }
  return deliverySteps.some(step => step.key === status) ? status : 'not_ready';
};

const formatTime = (value?: string) => {
  if (!value) {
    return 'Pending shop estimate';
  }
  const parsed = new Date(`1970-01-01T${value}`);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

const formatTimestamp = (value?: string | null) => {
  if (!value) {
    return undefined;
  }
  const parsed = new Date(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return `${parsed.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${parsed.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  })}`;
};

const LaundryProgressDetails: React.FC<Props> = ({ route, navigation }) => {
  const { bookingId } = route.params;
  const { showAlert } = useAlert();
  const { userData } = useUserData();
  const { height: windowHeight } = useWindowDimensions();
  const [pickupExpanded, setPickupExpanded] = useState(route.name === 'PickupBookingDetails');
  const [deliveryExpanded, setDeliveryExpanded] = useState(route.name === 'DeliveryBookingDetails');
  const [paymentPanelExpanded, setPaymentPanelExpanded] = useState(false);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [startingPayment, setStartingPayment] = useState(false);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [savingPaymentMethod, setSavingPaymentMethod] = useState(false);
  const [isChangingPaymentMethod, setIsChangingPaymentMethod] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const isVerifyingPayment = useRef(false);
  const paymentPanelProgress = useRef(new Animated.Value(0)).current;
  const defaultExpandedPaymentPanelHeight = Math.min(windowHeight * 0.45, 360);

  useEffect(() => {
    Animated.timing(paymentPanelProgress, {
      toValue: paymentPanelExpanded ? 1 : 0,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [paymentPanelExpanded, paymentPanelProgress]);

  const fetchDetails = useCallback(async (silent = false) => {
    try {
      if (!silent) {
        setLoading(true);
      }
      const response = await api.get(`${API_ENDPOINTS.BOOKINGS.BASE}/${bookingId}`);
      const payload = response?.data;
      const bookingData = payload?.booking_id ? payload : payload?.data;
      setBooking(bookingData?.booking_id ? bookingData : null);
    } catch (error: any) {
      if (!silent) {
        showAlert(
          'Error',
          error?.response?.data?.message || 'Failed to load laundry progress.',
          undefined,
          'error',
        );
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [bookingId, showAlert]);

  useEffect(() => {
    fetchDetails();
    const intervalId = setInterval(() => fetchDetails(true), 5000);
    return () => clearInterval(intervalId);
  }, [fetchDetails]);

  useEffect(() => {
    const customerId = userData?.customerId || null;
    if (customerId && !socketService.isConnected()) {
      try {
        socketService.connect(customerId, 'customer');
      } catch {
        // The polling fallback continues if the socket cannot connect.
      }
    }

    const onBookingUpdated = (payload: {
      bookingId?: number;
      booking_id?: number;
      status?: string;
      booking_status?: string;
      booking_date?: string;
      delivery_status?: string;
      payment_status?: string;
      payment_method?: string;
    }) => {
      if (!payload) return;
      const incomingBookingId = Number(payload.bookingId ?? payload.booking_id);
      if (!incomingBookingId || incomingBookingId !== Number(bookingId)) return;

      setBooking(previous => {
        if (!previous) return previous;
        return {
          ...previous,
          ...(payload.booking_status || payload.status
            ? { booking_status: payload.booking_status || payload.status }
            : {}),
          ...(payload.booking_date ? { booking_date: payload.booking_date } : {}),
          ...(payload.delivery_status ? { delivery_status: payload.delivery_status } : {}),
          ...(payload.payment_status ? { payment_status: payload.payment_status } : {}),
          ...(payload.payment_method ? { payment_method: payload.payment_method } : {}),
        };
      });

      // Fetch the complete booking so payment totals and related fields stay in sync.
      fetchDetails(true);
    };

    const onNewNotification = (notification: any) => {
      const notificationBookingId = Number(notification?.booking_id || notification?.bookingId);
      const isPaymentUpdate =
        notification?.type === 'payment_status_updated' ||
        notification?.message === 'Payment status updated';
      if ((notificationBookingId && notificationBookingId === Number(bookingId)) || isPaymentUpdate) {
        fetchDetails(true);
      }
    };

    const onDeliveryUpdated = (payload: {
      booking_id?: number;
      bookingId?: number;
      status?: string;
      estimated_delivery_time?: string | null;
      delivery_time?: string | null;
    }) => {
      const incomingBookingId = Number(payload?.bookingId ?? payload?.booking_id);
      if (!incomingBookingId || incomingBookingId !== Number(bookingId)) return;
      setBooking(previous => previous ? {
        ...previous,
        ...(payload.status ? { delivery_status: payload.status } : {}),
        ...(payload.estimated_delivery_time
          ? { estimated_delivery_time: payload.estimated_delivery_time }
          : {}),
        ...(payload.delivery_time ? { delivery_time: payload.delivery_time } : {}),
      } : previous);
      fetchDetails(true);
    };

    socketService.onBookingUpdated(onBookingUpdated);
    socketService.onNewNotification(onNewNotification);
    socketService.onDeliveryUpdated(onDeliveryUpdated);

    return () => {
      socketService.offBookingUpdated();
      socketService.offNewNotification();
      socketService.offDeliveryUpdated();
    };
  }, [bookingId, fetchDetails, userData?.customerId]);

  const bookingStatus = String(booking?.booking_status || '').toLowerCase();
  const savedPickupCoordinate =
    normalizePickupCoordinate(
      booking?.requested_pickup_latitude,
      booking?.requested_pickup_longitude,
    ) ||
    parseLegacyPickupAddress(booking?.requested_pickup_address || '').coordinate;
  const isBookingDeclined = ['declined', 'rejected'].includes(bookingStatus);
  const laundryStatus = normalizeLaundryStatus(bookingStatus);
  const laundryStepIndex = laundryProgressSteps.findIndex(step => step.key === laundryStatus);
  const pickupStatus = normalizePickupStatus(booking?.delivery_status);
  const pickupStepIndex = pickupSteps.findIndex(step => step.key === pickupStatus);
  const deliveryStatus = normalizeDeliveryStatus(booking?.delivery_status);
  const deliveryStepIndex = deliverySteps.findIndex(step => step.key === deliveryStatus);
  const paymentMethod = String(booking?.payment_method || '').toLowerCase();
  const isQrPhPayment = paymentMethod === 'qrph';
  const isCodPayment = ['cash', 'cod'].includes(paymentMethod);
  const SelectedPaymentIcon = ['online', 'gcash', 'qrph'].includes(paymentMethod) ? Smartphone : Banknote;
  const paymentStatus = String(booking?.payment_status || '').toLowerCase();
  const hasConfirmedTotal = Boolean(
    booking?.total_amount != null &&
    Number.isFinite(Number(booking.total_amount)) &&
    Number(booking.total_amount) > 0 &&
    ['confirmed', 'awaiting_customer', 'accepted', 'declined']
      .includes(String(booking.price_confirmation_status || '').toLowerCase()),
  );
  const isDelivered = deliveryStatus === 'delivered';
  const isBookingCancelled = cancelledStatuses.includes(bookingStatus) || deliveryStatus === 'cancelled';
  const isPaid = paidStatuses.includes(paymentStatus);
  const canPayOnline = hasConfirmedTotal &&
    isDelivered &&
    ['online', 'gcash'].includes(paymentMethod) &&
    !isPaid &&
    !isBookingCancelled;
  const isPaymentSelectionOpen = deliveryStatus === 'out_for_delivery' || isDelivered;
  const hasActiveGcashCheckout = paymentMethod === 'gcash' && paymentStatus === 'pending';
  const canSelectPaymentMethod = hasConfirmedTotal &&
    isPaymentSelectionOpen &&
    !isPaid &&
    !hasActiveGcashCheckout &&
    !isBookingCancelled;

  const handleSavePaymentReceipt = () => {
    if (!booking || !isPaid || !booking.total_amount) return;

    const normalizedPaymentMethod = paymentMethod === 'gcash'
      ? 'gcash'
      : paymentMethod === 'online'
        ? 'online'
        : paymentMethod === 'cash'
          ? 'cash'
          : 'cod';

    navigation.navigate('MyBookingReceipt', {
      booking_id: booking.booking_id,
      receiptNumber: `ELB-${String(booking.booking_id).padStart(5, '0')}`,
      booking_type: 'Pick up',
      serviceName: booking.service_name || 'Laundry Service',
      estimatedWeightKg: booking.estimated_weight_kg ?? undefined,
      servicePrice: Number(booking.total_amount),
      selectedDate: booking.pickup_date || booking.created_at || booking.booking_date,
      payment: normalizedPaymentMethod,
      pickUpFee: 0,
      total: Number(booking.total_amount),
      shop_name: booking.shop_name,
      customerName: userData?.customerName || 'Customer',
      customerLastName: userData?.customerLastName || '',
      paymentStatus: 'paid',
    });
  };
  const expandedPaymentPanelHeight = isQrPhPayment && !isChangingPaymentMethod
    ? Math.min(windowHeight * 0.34, 280)
    : defaultExpandedPaymentPanelHeight;

  useEffect(() => {
    if (canSelectPaymentMethod) {
      setPaymentPanelExpanded(true);
    }
  }, [canSelectPaymentMethod]);

  const paymentPanelHeight = paymentPanelProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [96, expandedPaymentPanelHeight],
  });
  const progressContentInset = useMemo(
    () => ({ paddingBottom: paymentPanelExpanded ? expandedPaymentPanelHeight + 20 : 116 }),
    [expandedPaymentPanelHeight, paymentPanelExpanded],
  );

  const openShopChat = async () => {
    if (!booking || openingChat) {
      return;
    }
    setOpeningChat(true);
    try {
      const shopId = route.params.shopId || booking.shop_id;
      if (!Number.isFinite(Number(shopId)) || Number(shopId) <= 0) {
        throw new Error('Shop details are missing from this booking. Return to My Bookings and open it again.');
      }
      let shopAdminId = route.params.shopAdminId || booking.shop_admin_id;
      let shopLogo = route.params.shopLogo || booking.shop_logo;
      let shopName = route.params.shopName || booking.shop_name;
      if (!shopAdminId) {
        try {
          const response = await api.get(`/shop/${shopId}`);
          const shopData = response.data?.data || response.data;
          if (Number(shopData?.shop_id) === Number(shopId)) {
            shopAdminId = shopData.admin_id;
            shopLogo = shopData.logo || shopLogo;
            shopName = shopData.name || shopName;
          }
        } catch (error: any) {
          if (error?.response?.status !== 404) {
            throw error;
          }
        }
      }
      if (!shopAdminId) {
        const response = await api.get('/shop');
        const shops = Array.isArray(response.data) ? response.data : response.data?.data;
        const shopData = Array.isArray(shops)
          ? shops.find((item: any) => Number(item?.shop_id) === Number(shopId))
          : null;
        if (shopData) {
          shopAdminId = shopData.admin_id;
          shopLogo = shopData.logo || shopLogo;
          shopName = shopData.name || shopName;
        }
      }
      if (!shopAdminId) {
        throw new Error(`Could not resolve the shop conversation for booking #${booking.booking_id} (shop #${shopId}).`);
      }
      const logoUri = shopLogo
        ? (shopLogo.startsWith('http') ? shopLogo : `${API_CONFIG.BASE_ORIGIN}${shopLogo}`)
        : null;
      navigation.navigate('Convo', {
        shopName,
        shopId: String(shopId),
        receiverId: String(shopAdminId),
        receiverType: 'admin',
        avatar: logoUri ? { uri: logoUri } : null,
        useCreativeIcon: !logoUri,
      });
    } catch (error: any) {
      showAlert(
        'Unable to open chat',
        error?.response?.data?.message || error?.message || 'Please try again.',
        undefined,
        'error',
      );
    } finally {
      setOpeningChat(false);
    }
  };

  const selectPaymentMethod = async (method: 'cash' | 'online' | 'qrph') => {
    if (!booking || !canSelectPaymentMethod || savingPaymentMethod) {
      return;
    }
    setSavingPaymentMethod(true);
    try {
      await selectLaundryRequestPaymentMethod(booking.booking_id, method);
      await fetchDetails(true);
      setIsChangingPaymentMethod(false);
      showAlert(
        'Payment method saved',
        method === 'cash'
          ? 'Cash selected. The shop will confirm payment after receiving the cash.'
          : method === 'qrph'
            ? 'QR Ph selected. Ask the delivery staff to display the QR code when collecting payment.'
            : 'GCash via PayMongo selected. You can now pay with GCash.',
        undefined,
        'success',
      );
    } catch (error: any) {
      showAlert(
        'Unable to select payment method',
        error?.response?.data?.message || error?.message || 'Please try again.',
        undefined,
        'error',
      );
    } finally {
      setSavingPaymentMethod(false);
    }
  };

  const verifyGcashPayment = async () => {
    if (!booking || isVerifyingPayment.current) {
      return;
    }
    isVerifyingPayment.current = true;
    setVerifyingPayment(true);
    try {
      const result = await paymongoService.verifyPickupGCashPayment(booking.booking_id);
      setCheckoutUrl(null);
      await fetchDetails(true);
      if (result.status === 'paid') {
        showAlert('Payment successful', 'PayMongo confirmed your GCash payment.', undefined, 'success');
      } else if (result.status === 'failed') {
        showAlert('Payment not completed', 'The payment was canceled or unsuccessful. You can try again.', undefined, 'warning');
      } else {
        showAlert('Payment processing', 'PayMongo is still processing the payment. Check back shortly.', undefined, 'info');
      }
    } catch (error: any) {
      showAlert(
        'Unable to verify payment',
        error?.response?.data?.message || error?.message || 'Please try again.',
        undefined,
        'error',
      );
    } finally {
      isVerifyingPayment.current = false;
      setVerifyingPayment(false);
    }
  };

  const closeCheckout = () => {
    setCheckoutUrl(null);
    if (!isVerifyingPayment.current) {
      verifyGcashPayment();
    }
  };

  const startGcashPayment = async () => {
    if (!booking || !canPayOnline || startingPayment) {
      return;
    }
    setStartingPayment(true);
    try {
      const result = await paymongoService.createPickupGCashPayment(
        booking.booking_id,
        Number(booking.total_amount),
        `eLaba - ${booking.shop_name} - Laundry service (Pickup & Delivery)`,
      );
      if (result.status === 'paid') {
        await fetchDetails(true);
        showAlert('Payment successful', 'PayMongo confirmed your GCash payment.', undefined, 'success');
        return;
      }
      if (!result.paymentIntentId) {
        throw new Error('PayMongo did not return a checkout reference.');
      }
      if (result.redirectUrl) {
        setCheckoutUrl(result.redirectUrl);
        return;
      }

      const providerStatus = await paymongoService.pollPaymentStatus(result.paymentIntentId);
      if (providerStatus === 'succeeded' || providerStatus === 'canceled') {
        const verification = await paymongoService.verifyPickupGCashPayment(booking.booking_id);
        await fetchDetails(true);
        if (verification.status === 'paid') {
          showAlert('Payment successful', 'PayMongo confirmed your GCash payment.', undefined, 'success');
        } else if (verification.status === 'failed') {
          showAlert('Payment not completed', 'The payment was canceled or unsuccessful. You can try again.', undefined, 'warning');
        } else {
          showAlert('Payment processing', 'PayMongo is still processing the payment. Check back shortly.', undefined, 'info');
        }
      } else {
        showAlert('Payment processing', 'The GCash payment is still processing. Please check again shortly.', undefined, 'info');
      }
    } catch (error: any) {
      showAlert(
        'Unable to start GCash payment',
        error?.response?.data?.message || error?.message || 'Please try again.',
        undefined,
        'error',
      );
    } finally {
      setStartingPayment(false);
    }
  };

  const handleCheckoutNavigation = (url: string) => {
    const path = url.split('?')[0].replace(/\/+$/, '').toLowerCase();
    if (
      path.endsWith('/api/payments/gcash/checkout/success') ||
      path.endsWith('/api/payments/gcash/checkout/cancel')
    ) {
      verifyGcashPayment();
    }
  };

  const handleCancel = () => {
    if (!booking || bookingStatus !== 'pending') {
      return;
    }
    showAlert('Cancel Booking', `Are you sure you want to cancel Order #${booking.booking_id}?`, [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes, Cancel',
        style: 'destructive',
        primary: true,
        onPress: async () => {
          try {
            await api.patch(`${API_ENDPOINTS.BOOKINGS.BASE}/${booking.booking_id}/status`, {
              status: 'cancelled',
              customer_id: booking.customer_id,
            });
            await fetchDetails();
            showAlert('Cancelled', 'Your pickup booking has been cancelled.', undefined, 'success');
          } catch (error: any) {
            showAlert('Error', error?.response?.data?.message || 'Failed to cancel booking.', undefined, 'error');
          }
        },
      },
    ], 'confirm');
  };

  const pickupStatusMessage: Record<PickupStatus, string> = {
    pending: 'Waiting for the shop to confirm your pickup.',
    out_for_pickup: 'The shop is on the way to pick up your laundry.',
    picked_up: 'Your laundry has been picked up.',
    at_shop: (booking?.delivery_status || '').trim().toLowerCase().replace(/ /g, '_') === 'at_shop'
      ? 'Your laundry has arrived at the shop.'
      : '',
  };
  const deliveryStatusMessage = isBookingDeclined
    ? 'This booking was declined. No pickup or delivery will take place.'
    : isBookingCancelled
      ? 'This pickup was cancelled. No delivery will take place.'
      : deliveryStatus === 'ready_for_delivery'
      ? 'Your laundry is ready for delivery.'
      : deliveryStatus === 'out_for_delivery'
        ? 'Your laundry is on the way.'
        : deliveryStatus === 'delivered'
          ? 'Your laundry has been delivered.'
          : 'Delivery tracking will begin when the shop marks your laundry ready for delivery.';

  return (
    <SafeAreaView style={styles.container}>
      <LinearGradient
        colors={['#6bd0d7', '#2d79d1']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.header}
      >
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Image source={require('../assets/img/icon/back.png')} style={styles.backIcon} />
        </TouchableOpacity>
          <Text style={styles.headerTitle}>Laundry Progress</Text>
          <View style={styles.headerSpacer} />
        </LinearGradient>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2d79d1" />
        </View>
      ) : !booking ? (
        <View style={styles.card}>
          <Text style={styles.value}>Laundry booking not found.</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.content}
          contentContainerStyle={[
            styles.contentContainer,
            progressContentInset,
          ]}
          showsVerticalScrollIndicator={false}
          onTouchStart={() => {
            if (paymentPanelExpanded) {
              setPaymentPanelExpanded(false);
            }
          }}
        >
          <View style={styles.card}>
            <View style={styles.laundryProgressHeader}>
              <View>
                <Text style={styles.sectionTitle}>Laundry Progress</Text>
                <Text style={styles.bookingNumber}>Booking #{bookingId}</Text>
              </View>
              <Text style={styles.requestDateSmall}>
                {booking.pickup_date || booking.created_at
                  ? new Date(booking.pickup_date || booking.created_at || '').toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : 'Date unavailable'}
              </Text>
            </View>
            {laundryStatus === 'cancelled' ? (
              <View style={styles.cancelled}>
                <Text style={styles.cancelledText}>
                  {isBookingDeclined ? 'Laundry request declined.' : 'Laundry request cancelled.'}
                </Text>
              </View>
            ) : (
              <>
                <LaundryProgressStepper activeIndex={laundryStepIndex} />
                <Text style={styles.message}>
                  {laundryStatus === 'completed'
                    ? 'Laundry service completed.'
                    : laundryStatus === 'processing'
                      ? 'Laundry is being processed at the shop.'
                      : laundryStatus === 'confirmed'
                        ? 'Your laundry request is confirmed.'
                        : 'Waiting for the shop to confirm your laundry request.'}
                </Text>
              </>
            )}
          </View>

          {!isBookingCancelled && (
          <View style={styles.progressCard}>
            <AccordionHeader
              title="Pickup Progress"
              summary={pickupStatusMessage[pickupStatus]}
              status={
                isBookingDeclined
                  ? 'Declined'
                  : bookingStatus === 'cancelled'
                    ? 'Cancelled'
                    : ['ready_for_delivery', 'out_for_delivery', 'delivered'].includes(
                        (booking?.delivery_status || '').trim().toLowerCase().replace(/ /g, '_'),
                      )
                      ? 'check'
                      : pickupStatus.replace(/_/g, ' ')
              }
              type="pickup"
              expanded={pickupExpanded}
              onPress={() => setPickupExpanded(value => !value)}
            />
            {pickupExpanded ? (
              <View style={styles.progressCardContent}>
                {isBookingCancelled ? (
                  <View style={styles.cancelled}>
                    <Text style={styles.cancelledText}>
                      {isBookingDeclined ? 'Pickup booking declined.' : 'Pickup booking cancelled.'}
                    </Text>
                  </View>
                ) : (
                  <>
                    <ProgressTimeline
                      steps={pickupSteps}
                      activeIndex={pickupStepIndex}
                      getTimestamp={step => {
                        if (step.key === 'pending') {
                          return formatTimestamp(booking.created_at);
                        }
                        if (step.key === 'out_for_pickup' && booking.estimated_pickup_time) {
                          return `Est. ${formatTime(booking.estimated_pickup_time)}`;
                        }
                        if (step.key === 'picked_up' && booking.pickup_time) {
                          return formatTimestamp(booking.pickup_time);
                        }
                        return undefined;
                      }}
                    />
                    <Text style={styles.message}>{pickupStatusMessage[pickupStatus]}</Text>
                  </>
                )}
                <View style={styles.accordionDetails}>
                  <Detail label="Shop" value={booking.shop_name} />
                  <Detail label="Service" value={booking.service_name || 'Laundry service'} />
                  <Detail label="Pickup address" value={booking.requested_pickup_address || 'Not specified'} />
                  {savedPickupCoordinate ? (
                    <View style={styles.pinnedLocation}>
                      <Text style={styles.pinnedLocationTitle}>Pinned pickup location</Text>
                      <View style={styles.pinnedLocationMap}>
                        <MapView
                          provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
                          style={styles.pinnedLocationMapView}
                          mapType="standard"
                          region={{
                            ...savedPickupCoordinate,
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
                          <Marker coordinate={savedPickupCoordinate} title="Pickup location" />
                        </MapView>
                      </View>
                    </View>
                  ) : null}
                  <Detail label="Estimated pickup time" value={formatTime(booking.estimated_pickup_time)} />
                  <Detail
                    label="Actual pickup time"
                    value={formatTimestamp(booking.pickup_time || undefined) || 'Not recorded yet'}
                  />
                  {bookingStatus !== 'cancelled' && ['pending', 'confirmed'].includes(bookingStatus) ? (
                    <TouchableOpacity style={styles.cancelButton} onPress={handleCancel}>
                      <Text style={styles.cancelButtonText}>Cancel Booking</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ) : null}
          </View>
          )}

          {!isBookingCancelled && (
          <View style={styles.progressCard}>
            <AccordionHeader
              title="Delivery Progress"
              summary={deliveryStatusMessage}
              status={isBookingDeclined
                ? 'Declined'
                : isBookingCancelled
                  ? 'Cancelled'
                  : deliveryStatus === 'not_ready'
                    ? 'Pending'
                    : deliveryStatus.replace(/_/g, ' ')}
              type="delivery"
              active={!isBookingCancelled && deliveryStatus !== 'not_ready'}
              expanded={deliveryExpanded}
              onPress={() => setDeliveryExpanded(value => !value)}
            />
            {deliveryExpanded ? (
              <>
                <View style={styles.progressCardContent}>
                  {isBookingCancelled ? (
                    <View style={styles.cancelled}>
                      <Text style={styles.cancelledText}>
                        {isBookingDeclined ? 'Delivery not available.' : 'Delivery cancelled.'}
                      </Text>
                    </View>
                  ) : (
                    <ProgressTimeline
                      steps={deliverySteps}
                      activeIndex={deliveryStepIndex}
                      getTimestamp={step => {
                        if (step.key === 'out_for_delivery' && booking.estimated_delivery_time) {
                          return `Est. ${formatTime(booking.estimated_delivery_time)}`;
                        }
                        if (step.key === 'delivered' && booking.delivery_time) {
                          return formatTimestamp(booking.delivery_time);
                        }
                        return undefined;
                      }}
                    />
                  )}
                  <Text style={styles.message}>{deliveryStatusMessage}</Text>
                  <Detail label="Shop" value={booking.shop_name} />
                  <Detail label="Service" value={booking.service_name || 'Laundry service'} />
                  <Detail label="Delivery address" value={booking.requested_delivery_address || 'Not specified'} />
                  <Detail label="Estimated delivery time" value={formatTime(booking.estimated_delivery_time)} />
                  <Detail
                    label="Delivered at"
                    value={formatTimestamp(booking.delivery_time) || 'Not delivered yet'}
                  />
                </View>
              </>
            ) : null}
          </View>
          )}
        </ScrollView>
      )}

      {booking && !isBookingCancelled ? (
        <Animated.View style={[styles.paymentDock, { height: paymentPanelHeight }]}>
          {paymentPanelExpanded ? (
            <ScrollView
              style={[styles.paymentDockBody, { maxHeight: expandedPaymentPanelHeight - 100 }]}
              contentContainerStyle={styles.paymentDockBodyContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.paymentDockTotalRow}>
                <Text style={styles.paymentDockTotalLabel}>Confirmed total</Text>
                <Text style={styles.paymentDockTotal}>
                  {hasConfirmedTotal ? `₱${Number(booking.total_amount).toFixed(2)}` : 'Pending'}
                </Text>
              </View>

              {isBookingCancelled ? (
                <Text style={styles.paymentHint}>Payment is unavailable for a cancelled request.</Text>
              ) : !hasConfirmedTotal ? (
                <Text style={styles.paymentHint}>Payment options will appear after the shop confirms the total.</Text>
              ) : isPaid ? (
                <>
                  <Text style={styles.paymentSuccess}>Payment completed.</Text>
                  <TouchableOpacity
                    style={styles.saveReceiptButton}
                    onPress={handleSavePaymentReceipt}
                    accessibilityRole="button"
                    accessibilityLabel="Save payment receipt"
                  >
                    <Icons.Receipt size={18} color="#ffffff" />
                    <Text style={styles.saveReceiptButtonText}>Save Payment Receipt</Text>
                  </TouchableOpacity>
                </>
              ) : isQrPhPayment && !isChangingPaymentMethod ? (
                <View style={styles.qrPhPaymentCard}>
                  <View style={styles.qrPhPaymentCardHeader}>
                    <Image
                      source={require('../assets/img/icon/qr-ph.png')}
                      style={styles.qrPhPaymentCardLogo}
                      resizeMode="contain"
                      accessibilityLabel="QR Ph"
                    />
                    <View style={styles.qrPhPaymentCopy}>
                      <Text style={styles.qrPhPaymentTitle}>QR Ph selected</Text>
                      <Text style={styles.qrPhPaymentDescription}>
                        {paymentStatus === 'pending'
                          ? 'Staff will show the code when collecting payment.'
                          : `Payment ${paymentStatus || 'not completed'}. Ask staff for a new code.`}
                      </Text>
                    </View>
                    <View style={styles.qrPhPendingBadge}>
                      <Text style={styles.qrPhPendingBadgeText}>
                        {paymentStatus === 'pending' ? 'PENDING' : paymentStatus.toUpperCase()}
                      </Text>
                    </View>
                  </View>
                  {canSelectPaymentMethod ? (
                    <TouchableOpacity
                      style={styles.qrPhChangeButton}
                      onPress={() => setIsChangingPaymentMethod(true)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.qrPhChangeButtonText}>Change payment method</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : !isPaymentSelectionOpen ? (
                <Text style={styles.paymentHint}>
                  Payment method choices will be available when the delivery staff is on the way.
                </Text>
              ) : (
                <>
                  {booking.payment_method && !isChangingPaymentMethod ? (
                    <View style={styles.paymentMethodSelectionRow}>
                      <View style={styles.paymentMethodIcon}>
                        {isQrPhPayment ? (
                          <Image
                            source={require('../assets/img/icon/qr-ph.png')}
                            style={styles.qrPhSelectedIcon}
                            resizeMode="contain"
                            accessibilityLabel="QR Ph"
                          />
                        ) : isCodPayment ? (
                          <Image
                            source={require('../assets/img/icon/cod.png')}
                            style={styles.codSelectedIcon}
                            resizeMode="contain"
                            accessibilityLabel="Cash on Delivery"
                          />
                        ) : (
                          <SelectedPaymentIcon size={20} color="#2563eb" strokeWidth={2.2} />
                        )}
                      </View>
                      <View style={styles.paymentMethodCurrent}>
                        <Text style={styles.paymentMethodCurrentLabel}>Selected payment method</Text>
                        <Text style={styles.paymentMethodCurrentValue}>
                          {isQrPhPayment
                            ? 'QR Ph'
                            : ['online', 'gcash'].includes(paymentMethod)
                              ? 'GCash via PayMongo'
                              : 'Cash on Delivery (COD)'}
                        </Text>
                      </View>
                      {canSelectPaymentMethod ? (
                        <TouchableOpacity
                          style={styles.paymentMethodChangeButton}
                          onPress={() => setIsChangingPaymentMethod(true)}
                          accessibilityRole="button"
                        >
                          <Text style={styles.paymentMethodChangeText}>Change</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ) : (
                    <>
                      <View style={styles.paymentMethodHeader}>
                        <Text style={styles.paymentMethodTitle}>
                          {isChangingPaymentMethod ? 'Change payment method' : 'Choose payment method'}
                        </Text>
                        {isChangingPaymentMethod ? (
                          <TouchableOpacity
                            onPress={() => setIsChangingPaymentMethod(false)}
                            disabled={savingPaymentMethod}
                            accessibilityRole="button"
                            style={styles.paymentMethodCancelButton}
                          >
                            <Text style={styles.paymentMethodCancelText}>Cancel</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <TouchableOpacity
                        style={[
                          styles.paymentMethodButton,
                          ['cod', 'cash'].includes(paymentMethod) && styles.paymentMethodButtonSelected,
                          (!canSelectPaymentMethod || savingPaymentMethod) && styles.paymentButtonDisabled,
                        ]}
                        onPress={() => selectPaymentMethod('cash')}
                        disabled={!canSelectPaymentMethod || savingPaymentMethod}
                        accessibilityRole="radio"
                        accessibilityState={{
                          selected: ['cod', 'cash'].includes(paymentMethod),
                          disabled: !canSelectPaymentMethod || savingPaymentMethod,
                        }}
                      >
                        <View style={[
                          styles.paymentMethodOptionIcon,
                          styles.paymentMethodWideIconContainer,
                          ['cod', 'cash'].includes(paymentMethod) && styles.paymentMethodOptionIconSelected,
                        ]}>
                          <Image
                            source={require('../assets/img/icon/cod.png')}
                            style={styles.codMethodIcon}
                            resizeMode="contain"
                            accessibilityLabel="Cash on Delivery"
                          />
                        </View>
                        <View style={styles.paymentMethodOptionCopy}>
                          <Text style={[
                            styles.paymentMethodButtonTitle,
                            ['cod', 'cash'].includes(paymentMethod) && styles.paymentMethodButtonTitleSelected,
                          ]}>
                            Cash on Delivery (COD)
                          </Text>
                          <Text style={[
                            styles.paymentMethodDescription,
                            ['cod', 'cash'].includes(paymentMethod) && styles.paymentMethodDescriptionSelected,
                          ]}>
                            Pay the shop in cash upon delivery.
                          </Text>
                        </View>
                        {['cod', 'cash'].includes(paymentMethod) ? (
                          <View style={styles.paymentMethodCheck}>
                            <Check size={14} color="#fff" strokeWidth={3} />
                          </View>
                        ) : null}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.paymentMethodButton,
                          ['online', 'gcash'].includes(paymentMethod) && styles.paymentMethodButtonSelected,
                          (!canSelectPaymentMethod || savingPaymentMethod) && styles.paymentButtonDisabled,
                        ]}
                        onPress={() => selectPaymentMethod('online')}
                        disabled={!canSelectPaymentMethod || savingPaymentMethod}
                        accessibilityRole="radio"
                        accessibilityState={{
                          selected: ['online', 'gcash'].includes(paymentMethod),
                          disabled: !canSelectPaymentMethod || savingPaymentMethod,
                        }}
                      >
                        <View style={[
                          styles.paymentMethodOptionIcon,
                          ['online', 'gcash'].includes(paymentMethod) && styles.paymentMethodOptionIconSelected,
                        ]}>
                          <Smartphone size={20} color={['online', 'gcash'].includes(paymentMethod) ? '#2563eb' : '#64748b'} />
                        </View>
                        <View style={styles.paymentMethodOptionCopy}>
                          <Text style={[
                            styles.paymentMethodButtonTitle,
                            ['online', 'gcash'].includes(paymentMethod) && styles.paymentMethodButtonTitleSelected,
                          ]}>
                            GCash via PayMongo
                          </Text>
                          <Text style={[
                            styles.paymentMethodDescription,
                            ['online', 'gcash'].includes(paymentMethod) && styles.paymentMethodDescriptionSelected,
                          ]}>
                            Pay the confirmed total with GCash.
                          </Text>
                        </View>
                        {['online', 'gcash'].includes(paymentMethod) ? (
                          <View style={styles.paymentMethodCheck}>
                            <Check size={14} color="#fff" strokeWidth={3} />
                          </View>
                        ) : null}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.paymentMethodButton,
                          isQrPhPayment && styles.paymentMethodButtonSelected,
                          (!canSelectPaymentMethod || savingPaymentMethod) && styles.paymentButtonDisabled,
                        ]}
                        onPress={() => selectPaymentMethod('qrph')}
                        disabled={!canSelectPaymentMethod || savingPaymentMethod}
                        accessibilityRole="radio"
                        accessibilityState={{
                          selected: isQrPhPayment,
                          disabled: !canSelectPaymentMethod || savingPaymentMethod,
                        }}
                      >
                        <View style={[
                          styles.paymentMethodOptionIcon,
                          styles.paymentMethodWideIconContainer,
                          isQrPhPayment && styles.paymentMethodOptionIconSelected,
                        ]}>
                          <Image
                            source={require('../assets/img/icon/qr-ph.png')}
                            style={styles.qrPhMethodIcon}
                            resizeMode="contain"
                            accessibilityLabel="QR Ph"
                          />
                        </View>
                        <View style={styles.paymentMethodOptionCopy}>
                          <Text style={[
                            styles.paymentMethodButtonTitle,
                            isQrPhPayment && styles.paymentMethodButtonTitleSelected,
                          ]}>
                            QR Ph
                          </Text>
                          <Text style={[
                            styles.paymentMethodDescription,
                            isQrPhPayment && styles.paymentMethodDescriptionSelected,
                          ]}>
                            Scan with GCash, Maya, or a supported banking app. Staff will display the code.
                          </Text>
                        </View>
                        {isQrPhPayment ? (
                          <View style={styles.paymentMethodCheck}>
                            <Check size={14} color="#fff" strokeWidth={3} />
                          </View>
                        ) : null}
                      </TouchableOpacity>
                    </>
                  )}
                  {canPayOnline && !isChangingPaymentMethod ? (
                    <TouchableOpacity
                      style={[styles.paymentButton, startingPayment && styles.paymentButtonDisabled]}
                      onPress={startGcashPayment}
                      disabled={startingPayment}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: startingPayment }}
                    >
                      {startingPayment ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Text style={styles.paymentButtonText}>Pay online with GCash</Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </ScrollView>
          ) : null}
          <View style={styles.paymentDockFooter}>
            <TouchableOpacity
              style={[styles.chatAction, openingChat && styles.paymentButtonDisabled]}
              onPress={openShopChat}
              disabled={openingChat}
              accessibilityRole="button"
              accessibilityLabel={`Message ${booking.shop_name}`}
            >
              {openingChat ? (
                <ActivityIndicator size="small" color="#2563eb" />
              ) : (
                <MessageCircle size={20} color="#2563eb" />
              )}
              <Text style={styles.chatActionText}>Chat</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.paymentDockToggle}
              onPress={() => setPaymentPanelExpanded(value => !value)}
              accessibilityRole="button"
              accessibilityState={{ expanded: paymentPanelExpanded }}
            >
              <View style={styles.paymentDockSummary}>
                <Text style={styles.paymentDockSummaryTitle}>
                  {isPaid
                    ? 'Paid'
                    : isQrPhPayment
                      ? 'QR Ph payment'
                    : paymentMethod
                      ? paymentMethod === 'gcash' || paymentMethod === 'online'
                        ? 'GCash via PayMongo'
                        : 'Cash on delivery'
                      : canSelectPaymentMethod ? 'Choose payment method' : 'Payment'}
                </Text>
                <Text style={styles.paymentDockSummarySubtitle}>
                  {hasConfirmedTotal
                    ? `₱${Number(booking.total_amount).toFixed(2)}${
                        isQrPhPayment && !isPaid
                          ? paymentStatus === 'pending' ? ' · Scan with delivery staff' : ' · Request a new QR'
                          : canSelectPaymentMethod && !paymentMethod && deliveryStatus === 'out_for_delivery'
                            ? ' · Choose COD or QR Ph'
                          : !isDelivered && !isPaid ? ' · Pay after delivery' : ''
                      }`
                    : 'Waiting for confirmed total'}
                </Text>
              </View>
              {paymentPanelExpanded
                ? <ChevronDown size={20} color="#2563eb" />
                : <ChevronUp size={20} color="#2563eb" />}
            </TouchableOpacity>
          </View>
        </Animated.View>
      ) : null}

      <Modal
        visible={checkoutUrl !== null}
        animationType="slide"
        onRequestClose={closeCheckout}
      >
        <SafeAreaView style={styles.checkoutModal}>
          <View style={styles.checkoutHeader}>
            <TouchableOpacity onPress={closeCheckout} disabled={verifyingPayment}>
              <Text style={styles.checkoutCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
          {checkoutUrl ? (
            <WebView
              source={{ uri: checkoutUrl }}
              onNavigationStateChange={navigationState => handleCheckoutNavigation(navigationState.url || '')}
              startInLoadingState
              renderLoading={() => (
                <View style={styles.checkoutLoading}>
                  <ActivityIndicator size="large" color="#137cbd" />
                  <Text style={styles.checkoutLoadingText}>Loading GCash checkout…</Text>
                </View>
              )}
            />
          ) : null}
          {verifyingPayment ? (
            <View style={styles.verificationOverlay}>
              <ActivityIndicator size="large" color="#fff" />
              <Text style={styles.verificationText}>Verifying payment…</Text>
            </View>
          ) : null}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

const Detail = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.detailRow}>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.value}>{value}</Text>
  </View>
);

const ProgressTimeline = ({
  steps,
  activeIndex,
  getTimestamp,
}: {
  steps: Array<{ key: string; label: string }>;
  activeIndex: number;
  getTimestamp: (step: { key: string; label: string }) => string | undefined;
}) => (
  <View style={styles.timeline}>
    {steps.map((step, index) => {
      const isCompleted = activeIndex >= 0 && index < activeIndex;
      const isCurrent = activeIndex >= 0 && index === activeIndex;
      return (
        <View style={styles.timelineStep} key={step.key}>
          <View style={styles.timelineMarkerColumn}>
            <View
              style={[
                styles.dot,
                isCompleted && styles.completedDot,
                isCurrent && styles.activeDot,
              ]}
            />
            {index < steps.length - 1 ? (
              <View style={[styles.timelineConnector, index < activeIndex && styles.completedLine]} />
            ) : null}
          </View>
          <Text
            style={[
              styles.stepLabel,
              isCompleted && styles.completedLabel,
              isCurrent && styles.activeLabel,
            ]}
          >
            {step.label}
          </Text>
          <Text style={styles.timelineTimestamp}>
            {getTimestamp(step) || '—'}
          </Text>
        </View>
      );
    })}
  </View>
);

const LaundryProgressStepper = ({ activeIndex }: { activeIndex: number }) => (
  <View style={styles.laundryStepper}>
    {laundryProgressSteps.map((step, index) => {
      const isCompleted = activeIndex >= 0 && index < activeIndex;
      const isCurrent = activeIndex >= 0 && index === activeIndex;
      const CurrentIcon = step.icon;
      return (
        <View style={styles.laundryStep} key={step.key}>
          <View style={styles.laundryMarker}>
            {isCurrent ? (
              <View style={styles.laundryCurrentIcon}>
                <CurrentIcon size={14} color="#fff" strokeWidth={2.5} />
              </View>
            ) : (
              <View
                style={[
                  styles.laundryStepDot,
                  isCompleted && styles.laundryCompletedDot,
                ]}
              />
            )}
          </View>
          {index < laundryProgressSteps.length - 1 ? (
            <View
              style={[
                styles.laundryStepLine,
                index < activeIndex && styles.laundryCompletedLine,
              ]}
            />
          ) : null}
          <Text
            style={[
              styles.laundryStepLabel,
              isCompleted && styles.laundryCompletedLabel,
              isCurrent && styles.activeLabel,
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            maxFontSizeMultiplier={1.15}
          >
            {step.label}
          </Text>
        </View>
      );
    })}
  </View>
);

const AccordionHeader = ({
  title,
  summary,
  status,
  type,
  active = true,
  expanded,
  onPress,
}: {
  title: string;
  summary: string;
  status: string;
  type: 'pickup' | 'delivery';
  active?: boolean;
  expanded: boolean;
  onPress: () => void;
}) => (
  <TouchableOpacity
    style={styles.accordionHeader}
    onPress={onPress}
    accessibilityRole="button"
    accessibilityState={{ expanded }}
  >
    <LinearGradient
      colors={active ? ['#eff8ff', '#dbeafe'] : ['#f8fafc', '#e2e8f0']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={styles.accordionHeaderBackground}
    >
      <View style={styles.accordionIconWrap}>
        {type === 'pickup'
          ? <Truck size={24} color={active ? '#2563eb' : '#64748b'} strokeWidth={2.2} />
          : <PackageCheck size={24} color={active ? '#2563eb' : '#64748b'} strokeWidth={2.2} />}
      </View>
      <View style={styles.accordionHeaderCopy}>
        <Text style={[styles.accordionTitle, !active && styles.accordionTitleInactive]}>{title}</Text>
        <Text style={[styles.accordionSummary, !active && styles.accordionSummaryInactive]} numberOfLines={1}>
          {summary}
        </Text>
      </View>
      <View style={styles.accordionHeaderSide}>
        <View style={[styles.accordionStatusBadge, !active && styles.accordionStatusBadgeInactive]}>
          {status === 'check' ? (
            <View
              style={[
                styles.completedCheckBadge,
                !active && styles.completedCheckBadgeInactive,
              ]}
              accessibilityLabel="Pickup completed"
              accessibilityRole="image"
            >
              <Check size={14} color="#fff" strokeWidth={2.8} />
            </View>
          ) : (
            <Text style={[styles.accordionStatus, !active && styles.accordionStatusInactive]}>{status}</Text>
          )}
        </View>
        {expanded
          ? <ChevronUp size={18} color={active ? '#2563eb' : '#64748b'} />
          : <ChevronDown size={18} color={active ? '#2563eb' : '#64748b'} />}
      </View>
    </LinearGradient>
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 35, paddingBottom: 15, paddingHorizontal: 15 },
  backButton: { padding: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.2)' },
  backIcon: { width: 24, height: 24, resizeMode: 'contain', tintColor: '#fff' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#fff', flex: 1, textAlign: 'center' },
  headerSpacer: { width: 40 },
  content: { flex: 1 },
  contentContainer: { paddingVertical: 4 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card: { backgroundColor: '#fff', marginHorizontal: 16, marginTop: 12, padding: 16, borderRadius: 14, borderWidth: 1, borderColor: '#edf1f5', elevation: 1 },
  laundryProgressHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  requestDateSmall: { color: '#64748b', fontSize: 11, fontWeight: '600', marginTop: 2 },
  progressCard: { backgroundColor: '#fff', marginHorizontal: 16, marginTop: 12, borderRadius: 16, borderWidth: 1, borderColor: '#dbeafe', overflow: 'hidden', elevation: 1 },
  progressCardContent: { padding: 16 },
  paymentDock: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 20, backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: 1, borderColor: '#dbeafe', paddingTop: 8, paddingBottom: 8, paddingHorizontal: 16, overflow: 'hidden', elevation: 16, shadowColor: '#0f172a', shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: -4 } },
  paymentDockBody: { flexShrink: 1 },
  paymentDockBodyContent: { paddingBottom: 12 },
  paymentDockTotalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  paymentDockTotalLabel: { color: '#64748b', fontSize: 13, fontWeight: '600' },
  paymentDockTotal: { color: '#0f172a', fontSize: 19, fontWeight: '800' },
  paymentDockFooter: { minHeight: 72, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#edf1f5', paddingTop: 8 },
  chatAction: { width: 68, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#eff6ff', marginRight: 12 },
  chatActionText: { marginTop: 3, color: '#2563eb', fontSize: 11, fontWeight: '700' },
  paymentDockToggle: { flex: 1, minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#f8fafc' },
  paymentDockSummary: { flex: 1 },
  paymentDockSummaryTitle: { color: '#1e293b', fontSize: 14, fontWeight: '800' },
  paymentDockSummarySubtitle: { marginTop: 3, color: '#64748b', fontSize: 12 },
  qrPhPaymentCard: { marginTop: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#dbeafe', backgroundColor: '#f5f9ff' },
  qrPhPaymentCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  qrPhPaymentCardLogo: { width: 42, height: 22 },
  qrPhPaymentCopy: { flex: 1 },
  qrPhPaymentTitle: { color: '#1e3a8a', fontSize: 13, fontWeight: '800' },
  qrPhPaymentDescription: { marginTop: 3, color: '#64748b', fontSize: 11, lineHeight: 15 },
  qrPhPendingBadge: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 999, backgroundColor: '#fef3c7' },
  qrPhPendingBadgeText: { color: '#92400e', fontSize: 9, fontWeight: '800' },
  qrPhChangeButton: { alignSelf: 'flex-end', marginTop: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#fff' },
  qrPhChangeButtonText: { color: '#2563eb', fontSize: 11, fontWeight: '700' },
  sectionTitle: { color: '#1e293b', fontSize: 16, fontWeight: '700', marginBottom: 14 },
  bookingNumber: { marginTop: -8, marginBottom: 12, color: '#64748b', fontSize: 12, fontWeight: '600' },
  laundryStepper: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginTop: 2 },
  laundryStep: { flex: 1, alignItems: 'center', position: 'relative' },
  laundryMarker: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  laundryCurrentIcon: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#2d79d1', alignItems: 'center', justifyContent: 'center' },
  laundryStepDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: '#e2e8f0' },
  laundryStepLine: { position: 'absolute', top: 11, left: '50%', right: '-50%', height: 2, backgroundColor: '#e2e8f0', zIndex: 0 },
  laundryStepLabel: { width: '100%', marginTop: 8, paddingHorizontal: 1, color: '#94a3b8', fontSize: 10, fontWeight: '600', textAlign: 'center' },
  accordionHeader: { overflow: 'hidden' },
  accordionHeaderBackground: { minHeight: 88, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12 },
  accordionIconWrap: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.8)', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  accordionHeaderCopy: { flex: 1, paddingRight: 8 },
  accordionTitle: { color: '#172554', fontSize: 16, fontWeight: '800' },
  accordionTitleInactive: { color: '#475569' },
  accordionSummary: { marginTop: 4, color: '#475569', fontSize: 12, lineHeight: 16 },
  accordionSummaryInactive: { color: '#64748b' },
  accordionHeaderSide: { alignItems: 'center', justifyContent: 'center', gap: 7, minWidth: 76 },
  accordionStatusBadge: { backgroundColor: '#2563eb', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, maxWidth: 110 },
  accordionStatusBadgeInactive: { backgroundColor: '#94a3b8' },
  completedCheckBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#2563eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  completedCheckBadgeInactive: {
    backgroundColor: '#64748b',
    borderColor: '#cbd5e1',
  },
  accordionStatus: { color: '#fff', fontSize: 10, fontWeight: '800', textTransform: 'capitalize', textAlign: 'center' },
  accordionStatusInactive: { color: '#f8fafc' },
  accordionDetails: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#edf1f5' },
  pinnedLocation: { marginTop: 8, marginBottom: 8 },
  pinnedLocationTitle: { marginBottom: 8, color: '#334155', fontSize: 13, fontWeight: '700' },
  pinnedLocationMap: {
    height: 176,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#dbe4ee',
    borderRadius: 12,
    backgroundColor: '#f1f5f9',
  },
  pinnedLocationMapView: StyleSheet.absoluteFillObject,
  timeline: { paddingVertical: 2 },
  timelineStep: { flexDirection: 'row', alignItems: 'stretch', minHeight: 48 },
  timelineMarkerColumn: { width: 24, alignItems: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#e2e8f0' },
  activeDot: { backgroundColor: '#2d79d1' },
  completedDot: { backgroundColor: '#0f766e' },
  laundryCompletedDot: { backgroundColor: '#2d79d1' },
  timelineConnector: { width: 2, flex: 1, minHeight: 30, backgroundColor: '#e2e8f0' },
  completedLine: { backgroundColor: '#0f766e' },
  laundryCompletedLine: { backgroundColor: '#2d79d1' },
  stepLabel: { flex: 1, paddingLeft: 12, paddingBottom: 18, color: '#94a3b8', fontSize: 14, fontWeight: '600' },
  timelineTimestamp: { width: 104, paddingBottom: 18, color: '#64748b', fontSize: 11, fontWeight: '500', textAlign: 'right' },
  completedLabel: { color: '#0f766e', fontWeight: '700' },
  laundryCompletedLabel: { color: '#2d79d1', fontWeight: '700' },
  activeLabel: { color: '#1e293b', fontWeight: '800' },
  message: { marginTop: 16, padding: 12, borderRadius: 10, backgroundColor: '#f0f9ff', color: '#0369a1', textAlign: 'center' },
  cancelled: { padding: 12, borderRadius: 10, backgroundColor: '#fef2f2' },
  cancelledText: { color: '#b91c1c', textAlign: 'center', fontWeight: '700' },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: 9, gap: 12 },
  label: { color: '#64748b', fontSize: 12, flex: 1 },
  value: { color: '#1e293b', fontWeight: '600', textAlign: 'right', flex: 2 },
  cancelButton: { alignSelf: 'flex-end', marginTop: 12, backgroundColor: '#ef4444', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 14 },
  cancelButtonText: { color: '#fff', fontWeight: '700' },
  paymentButton: { marginTop: 14, minHeight: 48, borderRadius: 10, backgroundColor: '#2d79d1', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  paymentButtonDisabled: { opacity: 0.65 },
  paymentButtonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  paymentSuccess: { marginTop: 12, color: '#15803d', fontWeight: '700' },
  saveReceiptButton: {
    marginTop: 12,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#2563eb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  saveReceiptButtonText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  paymentMethodTitle: { color: '#1e293b', fontSize: 15, fontWeight: '700' },
  paymentMethodSelectionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#f8fbff' },
  paymentMethodIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eff6ff' },
  paymentMethodCurrent: { flex: 1 },
  paymentMethodCurrentLabel: { color: '#64748b', fontSize: 11, fontWeight: '600', marginBottom: 3 },
  paymentMethodCurrentValue: { color: '#1e293b', fontSize: 14, fontWeight: '800' },
  paymentMethodHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  paymentMethodChangeButton: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 9, backgroundColor: '#2563eb' },
  paymentMethodChangeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  paymentMethodCancelButton: { paddingVertical: 8, paddingHorizontal: 10 },
  paymentMethodCancelText: { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  paymentMethodButton: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, minHeight: 72, borderRadius: 12, borderWidth: 1, borderColor: '#cbd5e1', padding: 12, backgroundColor: '#fff' },
  paymentMethodButtonSelected: { borderWidth: 2, borderColor: '#2d79d1', backgroundColor: '#eff6ff' },
  paymentMethodOptionIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f5f9' },
  paymentMethodOptionIconSelected: { backgroundColor: '#dbeafe' },
  paymentMethodWideIconContainer: { width: 54, borderRadius: 10 },
  qrPhMethodIcon: { width: 48, height: 15 },
  qrPhSelectedIcon: { width: 27, height: 19 },
  codMethodIcon: { width: 48, height: 27 },
  codSelectedIcon: { width: 29, height: 18 },
  paymentMethodOptionCopy: { flex: 1 },
  paymentMethodCheck: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563eb' },
  paymentMethodButtonTitle: { color: '#1e293b', fontSize: 14, fontWeight: '700' },
  paymentMethodButtonTitleSelected: { color: '#1d4ed8' },
  paymentMethodDescription: { marginTop: 4, color: '#64748b', fontSize: 12 },
  paymentMethodDescriptionSelected: { color: '#1e40af' },
  paymentHint: { marginTop: 12, color: '#64748b', fontSize: 13, lineHeight: 19 },
  checkoutModal: { flex: 1, backgroundColor: '#fff' },
  checkoutHeader: { height: 44, alignItems: 'flex-end', justifyContent: 'center', paddingHorizontal: 16 },
  checkoutCloseText: { color: '#137cbd', fontSize: 15, fontWeight: '700' },
  checkoutLoading: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  checkoutLoadingText: { marginTop: 8, color: '#334155' },
  verificationOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15, 23, 42, 0.75)' },
  verificationText: { marginTop: 10, color: '#fff', fontWeight: '600' },
});

export default LaundryProgressDetails;
