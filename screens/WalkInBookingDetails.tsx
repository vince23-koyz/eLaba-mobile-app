import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {
  BadgeCheck,
  Banknote,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Clock3,
  MessageCircle,
  Smartphone,
  WashingMachine,
} from 'lucide-react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/Navigator';
import axios from 'axios';
import { api, API_CONFIG, API_ENDPOINTS, setBaseOrigin, FALLBACK_ORIGINS, selectWalkInPaymentMethod } from '../config/api';
import paymongoService from '../services/paymongoService';
import { WebView } from 'react-native-webview';
import { useAlert } from '../context/AlertContext';
import socketService from '../services/socketService';
import { useUserData } from '../hook/useUserData';

type Order = {
  booking_id: number;
  booking_type: string;
  booking_date: string;
  booking_status: string;
  total_amount: number | null;
  price_confirmation_status?: string | null;
  estimated_weight_kg?: number | null;
  service_name?: string | null;
  shop_id: number;
  shop_admin_id?: number | string | null;
  shop_logo?: string | null;
  shop_name: string;
  customer_id: number;
  payment_method?: string;
  payment_status?: string;
};

const isGcash = (order: Order) => (order.payment_method || '').toLowerCase() === 'gcash';

function getPaymentMethodLabel(method?: string) {
  const normalized = String(method || '').trim().toLowerCase();
  if (normalized === 'cod') return 'Cash on Delivery';
  if (normalized === 'online') return 'GCash via PayMongo';
  if (normalized === 'gcash') return 'GCash via PayMongo';
  if (normalized === 'qrph') return 'QR Ph (pay at shop)';
  if (normalized === 'cash') return 'Cash';
  return method || 'Not selected';
}

type Props = NativeStackScreenProps<RootStackParamList, 'WalkInBookingDetails'>;

const WalkInBookingDetails: React.FC<Props> = ({ route, navigation }) => {
  const { bookingId } = route.params;
  const { showAlert } = useAlert();
  const { height: windowHeight } = useWindowDimensions();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [paymentPanelExpanded, setPaymentPanelExpanded] = useState(false);
  const [savingPaymentMethod, setSavingPaymentMethod] = useState(false);
  const [isChangingPaymentMethod, setIsChangingPaymentMethod] = useState(false);
  const [startingGcashPayment, setStartingGcashPayment] = useState(false);
  const [verifyingGcashPayment, setVerifyingGcashPayment] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [gcashCheckout, setGcashCheckout] = useState<{ paymentIntentId: string; redirectUrl: string } | null>(null);
  const { userData } = useUserData();
  const skeletonShimmer = useRef(new Animated.Value(0)).current;
  const verifyingGcashRef = useRef(false);
  const paymentPanelProgress = useRef(new Animated.Value(0)).current;
  const expandedPaymentPanelHeight = Math.min(windowHeight * 0.45, 360);
  const skeletonTranslate = skeletonShimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-260, 260],
  });

  useEffect(() => {
    Animated.timing(paymentPanelProgress, {
      toValue: paymentPanelExpanded ? 1 : 0,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [paymentPanelExpanded, paymentPanelProgress]);

  useEffect(() => {
    if (!loading) {
      return;
    }

    const animation = Animated.loop(
      Animated.timing(skeletonShimmer, {
        toValue: 1,
        duration: 1300,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => {
      animation.stop();
      skeletonShimmer.setValue(0);
    };
  }, [loading, skeletonShimmer]);

  const normalizeStatus = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s.includes('cancel') || s.includes('declin') || s.includes('reject')) return 'cancelled';
    if (s.includes('pending')) return 'pending';
    if (s.includes('confirm')) return 'confirmed';
    if (s.includes('progress') || s.includes('process')) return 'processing';
    if (s.includes('complete')) return 'completed';
    return 'pending';
  };

  type WalkInStep = 'pending' | 'confirmed' | 'processing' | 'completed' | 'cancelled';
  const status = normalizeStatus(order?.booking_status || 'pending') as WalkInStep;
  const isTerminalStatus = ['cancelled', 'canceled', 'declined', 'rejected'].includes(
    String(order?.booking_status || '').trim().toLowerCase(),
  );
  const isDeclinedRequest = ['declined', 'rejected'].includes(
    String(order?.booking_status || '').trim().toLowerCase(),
  );
  const steps = ['Pending', 'Confirmed', 'Processing', 'Completed'];
  const stepIcons = [Clock3, BadgeCheck, WashingMachine, CircleCheck];
  const stepMap: Record<Exclude<WalkInStep, 'cancelled'>, number> = {
    pending: 0,
    confirmed: 1,
    processing: 2,
    completed: 3,
  };
  const stepIndex = stepMap[(status === 'cancelled' ? 'pending' : status) as Exclude<WalkInStep, 'cancelled'>];
  const hasConfirmedTotal = Boolean(
    order?.total_amount != null &&
    Number.isFinite(Number(order.total_amount)) &&
    Number(order.total_amount) > 0 &&
    ['confirmed', 'awaiting_customer', 'accepted', 'declined']
      .includes((order?.price_confirmation_status || '').toLowerCase()),
  );
  const paymentStatus = String(order?.payment_status || '').toLowerCase();
  const paymentMethod = String(order?.payment_method || '').toLowerCase();
  const isCashPayment = ['cash', 'cod'].includes(paymentMethod);
  const SelectedPaymentIcon = ['online', 'gcash'].includes(paymentMethod) ? Smartphone : Banknote;
  const isPaid = ['paid', 'success', 'succeeded', 'completed'].includes(paymentStatus);
  const isWalkInRequest = String(order?.booking_type || '').trim().toLowerCase() === 'walk in';
  const canSelectPaymentMethod = !paymentStatus || ['pending', 'failed', 'cancelled'].includes(paymentStatus);
  const paymentPanelHeight = paymentPanelProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [96, expandedPaymentPanelHeight],
  });
  const progressContentInset = useMemo(
    () => ({ paddingBottom: paymentPanelExpanded ? expandedPaymentPanelHeight + 20 : 116 }),
    [expandedPaymentPanelHeight, paymentPanelExpanded],
  );

  const getStatusMessage = (key: string) => {
    const messages: { [key: string]: string } = {
      pending: 'Waiting for confirmation',
      confirmed: 'Your laundry request is queued for processing.',
      processing: 'Laundry in progress',
      completed: 'Laundry service completed.',
      cancelled: 'Laundry request cancelled.',
    };
    return messages[key] || 'Status unknown';
  };

  const fetchOrder = useMemo(() => {
    return async (silent = false) => {
      try {
        if (!silent) {
          setLoading(true);
        }
        // Fetch by ID (support both raw object and wrapped data)
        const res = await api.get(`${API_ENDPOINTS.BOOKINGS.BASE}/${bookingId}`);
        const payload = res?.data;
        const orderData = payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload.booking_id ? payload : payload.data)
          : null;
        if (orderData && orderData.booking_id) {
          setOrder(orderData as Order);
        } else {
          setOrder(null);
        }
      } catch (e: any) {
        const isNetworkError = !e?.response;
        if (e?.response?.status === 404) {
          setOrder(null);
        } else if (isNetworkError) {
          // Network failover to local dev servers
          const fallbacks = FALLBACK_ORIGINS;
          let recovered = false;
          for (const base of fallbacks) {
            try {
              const url = `${base}/api/bookings/${bookingId}`;
              const resp = await axios.get(url);
              const payload = resp?.data;
              const orderData = payload && typeof payload === 'object' && !Array.isArray(payload)
                ? (payload.booking_id ? payload : payload.data)
                : null;
              if (orderData && orderData.booking_id) {
                setOrder(orderData as Order);
                setBaseOrigin(base);
                recovered = true;
                break;
              }
            } catch {}
          }
          if (!recovered && !silent) {
            showAlert('Network Error', 'Unable to reach the server. Please try again later.', undefined, 'error');
          }
        } else if (!silent) {
          const msg = e?.response?.data?.message || 'Failed to load booking';
          showAlert('Error', msg, undefined, 'error');
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    };
  }, [bookingId, showAlert]);

  useEffect(() => {
    // Initial load
    fetchOrder();
  }, [fetchOrder]);

  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      fetchOrder(true);
    });

    return unsubscribe;
  }, [fetchOrder, navigation]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      fetchOrder(true);
    }, 5000);

    return () => clearInterval(intervalId);
  }, [fetchOrder]);

  // Realtime: connect and subscribe to booking updates and in-app notifications
  useEffect(() => {
    const customerId = userData?.customerId || null;
    if (customerId && !socketService.isConnected()) {
      try {
        socketService.connect(customerId, 'customer');
      } catch (e) {
        // non-fatal
      }
    }

    const onBookingUpdated = (payload: { bookingId?: number; booking_id?: number; status?: string; booking_status?: string; booking_date?: string; payment_status?: string; payment_method?: string }) => {
      if (!payload) return;
      const incomingBookingId = Number(payload.bookingId ?? payload.booking_id);
      if (!incomingBookingId || incomingBookingId !== Number(bookingId)) return;

      setOrder((prev) => {
        if (!prev) return prev;
        const next = { ...prev };
        if (payload.booking_status) next.booking_status = payload.booking_status;
        else if (payload.status) next.booking_status = payload.status;
        if (payload.booking_date) next.booking_date = payload.booking_date;
        if (payload.payment_status) next.payment_status = payload.payment_status;
        if (payload.payment_method) next.payment_method = payload.payment_method;
        return next;
      });

      // Refetch to keep all fields in sync
      fetchOrder(true);
    };
    const onNewNotif = (notif: any) => {
      const nBookingId = Number(notif?.booking_id || notif?.bookingId);
      const isPaymentUpdate = notif?.type === 'payment_status_updated' || notif?.message === 'Payment status updated';
      if ((nBookingId && nBookingId === Number(bookingId)) || isPaymentUpdate) {
        fetchOrder(true);
      }
    };

    socketService.onBookingUpdated(onBookingUpdated);
    socketService.onNewNotification(onNewNotif);

    return () => {
      socketService.offBookingUpdated();
      socketService.offNewNotification();
    };
  }, [bookingId, fetchOrder, userData?.customerId]);

  const renderSkeletonBlock = (style: object) => (
    <View style={[styles.skeletonBlock, style]}>
      <Animated.View
        style={[styles.skeletonShimmer, { transform: [{ translateX: skeletonTranslate }] }]}
      />
    </View>
  );

  const renderLoadingSkeleton = () => (
    <>
      {!isTerminalStatus && (
        <>
          <View style={styles.card}>
            {renderSkeletonBlock(styles.skeletonTitle)}
            <View style={styles.skeletonStepper}>
              {steps.map((step) => (
                <View key={step} style={styles.skeletonStep}>
                  {renderSkeletonBlock(styles.skeletonDot)}
                  {renderSkeletonBlock(styles.skeletonStepLabel)}
                </View>
              ))}
            </View>
            {renderSkeletonBlock(styles.skeletonMessage)}
          </View>
          <View style={styles.card}>
            {renderSkeletonBlock(styles.skeletonTitle)}
            {renderSkeletonBlock(styles.skeletonRow)}
            {renderSkeletonBlock(styles.skeletonRow)}
            {renderSkeletonBlock(styles.skeletonRow)}
            {renderSkeletonBlock(styles.skeletonRow)}
          </View>
        </>
      )}
    </>
  );

  const handleCancel = () => {
    if (!order) return;
    if (status !== 'pending') {
      showAlert('Not allowed', 'You can only cancel a booking while it is pending staff confirmation.', undefined, 'warning');
      return;
    }
    showAlert(
      'Cancel Booking',
      `Are you sure you want to cancel booking #${order.booking_id}?`,
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Yes, Cancel',
          style: 'destructive',
          primary: true,
          onPress: async () => {
            try {
              await api.patch(`${API_ENDPOINTS.BOOKINGS.BASE}/${order.booking_id}/status`, {
                status: 'cancelled',
                customer_id: order.customer_id,
              });
              setOrder({ ...order, booking_status: 'cancelled' as any });
              showAlert('Cancelled', 'Your booking has been cancelled.', [
                { text: 'OK', primary: true, onPress: () => navigation.goBack() }
              ], 'success');
            } catch (e: any) {
              showAlert('Error', e?.response?.data?.message || 'Failed to cancel booking', undefined, 'error');
            }
          },
        },
      ],
      'confirm'
    );
  };

  const openShopChat = async () => {
    if (!order || openingChat) {
      return;
    }

    setOpeningChat(true);
    try {
      const shopId = Number(order.shop_id);
      if (!Number.isFinite(shopId) || shopId <= 0) {
        throw new Error('Shop details are missing from this booking.');
      }

      let shopAdminId = order.shop_admin_id;
      let shopLogo = order.shop_logo;
      let shopName = order.shop_name;
      if (!shopAdminId) {
        try {
          const response = await api.get(`/shop/${shopId}`);
          const shopData = response.data?.data || response.data;
          if (Number(shopData?.shop_id) === shopId) {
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
          ? shops.find((item: any) => Number(item?.shop_id) === shopId)
          : null;
        if (shopData) {
          shopAdminId = shopData.admin_id;
          shopLogo = shopData.logo || shopLogo;
          shopName = shopData.name || shopName;
        }
      }

      if (!shopAdminId) {
        throw new Error(`Could not resolve the shop conversation for booking #${order.booking_id}.`);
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

  const handleSelectPaymentMethod = async (method: 'cash' | 'online' | 'qrph') => {
    if (!order || !isWalkInRequest || savingPaymentMethod || !hasConfirmedTotal) {
      return;
    }
    if (
      method === 'online' &&
      order.payment_method === 'gcash' &&
      String(order.payment_status || '').toLowerCase() === 'pending'
    ) {
      return;
    }

    setSavingPaymentMethod(true);
    try {
      const response = await selectWalkInPaymentMethod(order.booking_id, method);
      const savedPaymentMethod = response.data?.payment_method || method;
      setOrder(previous => previous
        ? { ...previous, payment_method: savedPaymentMethod, payment_status: 'pending' }
        : previous);
      setIsChangingPaymentMethod(false);
      if (method === 'online' || method === 'qrph') {
        return;
      }
      showAlert('Payment method saved', 'Cash has been selected for this booking.', undefined, 'success');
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

  const verifyGcashCheckout = async () => {
    if (!order || verifyingGcashRef.current) return;
    verifyingGcashRef.current = true;
    setVerifyingGcashPayment(true);
    try {
      const result = await paymongoService.verifyWalkInGCashPayment(order.booking_id);
      setGcashCheckout(null);
      await fetchOrder(true);
      if (result.status === 'paid') {
        showAlert('Payment successful', 'PayMongo confirmed your GCash payment.', undefined, 'success');
      } else if (result.status === 'failed') {
        showAlert('Payment not completed', 'The GCash payment was canceled or unsuccessful. You can try again.', undefined, 'warning');
      } else {
        showAlert('Payment processing', 'PayMongo is still processing the payment. This booking will update when the status is confirmed.', undefined, 'info');
      }
    } catch (error: any) {
      showAlert(
        'Unable to verify payment',
        error?.response?.data?.message || error?.message || 'Please try again.',
        undefined,
        'error',
      );
    } finally {
      verifyingGcashRef.current = false;
      setVerifyingGcashPayment(false);
    }
  };

  const handleStartGcashPayment = async () => {
    if (!order || startingGcashPayment || !hasConfirmedTotal) return;

    setStartingGcashPayment(true);
    try {
      if (paymentMethod !== 'gcash') {
        await selectWalkInPaymentMethod(order.booking_id, 'online');
        setOrder(previous => previous
          ? { ...previous, payment_method: 'online', payment_status: 'pending' }
          : previous);
      }
      const amount = Number(order.total_amount);
      const result = await paymongoService.createWalkInGCashPayment(
        order.booking_id,
        amount,
        `eLaba - ${order.shop_name} - Laundry service (Walk in)`,
      );
      setOrder(previous => previous
        ? { ...previous, payment_method: 'gcash', payment_status: 'pending' }
        : previous);

      if (result.status === 'paid') {
        await fetchOrder(true);
        showAlert('Payment successful', 'PayMongo confirmed your GCash payment.', undefined, 'success');
        return;
      }
      if (!result.paymentIntentId) {
        throw new Error('PayMongo did not return a checkout reference.');
      }
      if (result.redirectUrl) {
        setGcashCheckout({
          paymentIntentId: result.paymentIntentId,
          redirectUrl: result.redirectUrl,
        });
        return;
      }

      const providerStatus = await paymongoService.pollPaymentStatus(result.paymentIntentId);
      if (providerStatus === 'succeeded' || providerStatus === 'canceled') {
        const verification = await paymongoService.verifyWalkInGCashPayment(order.booking_id);
        await fetchOrder(true);
        if (verification.status === 'paid') {
          showAlert('Payment successful', 'PayMongo confirmed your GCash payment.', undefined, 'success');
        } else if (verification.status === 'failed') {
          showAlert('Payment not completed', 'The GCash payment was canceled or unsuccessful. You can try again.', undefined, 'warning');
        } else {
          showAlert('Payment processing', 'PayMongo is still processing the payment.', undefined, 'info');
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
      setStartingGcashPayment(false);
    }
  };

  const handleGcashWebViewNavigation = (url: string) => {
    const isSuccess =
      url.startsWith('https://example.com/success') ||
      url.includes('Payment Successful') ||
      (url.includes('success') && url.includes('payment'));
    const isCanceled =
      url.startsWith('https://example.com/cancel') ||
      url.includes('cancel');
    if (isSuccess || isCanceled) {
      verifyGcashCheckout();
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <LinearGradient
        colors={['#6bd0d7', '#2d79d1']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.header}
      >
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <Image source={require('../assets/img/icon/back.png')} style={styles.backIcon} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Laundry Progress</Text>
        <View style={{ width: 40 }} />
      </LinearGradient>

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
        {loading ? (
          renderLoadingSkeleton()
        ) : !order ? (
          <View style={styles.card}><Text>Booking not found</Text></View>
        ) : (
          <>
            {status === 'cancelled' ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Laundry Progress</Text>
                <View style={styles.statusMessageContainer}>
                  <Text style={styles.statusMessage}>
                    {isDeclinedRequest
                      ? 'This laundry booking was declined.'
                      : 'This laundry booking was cancelled.'}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Laundry Progress</Text>
                <View style={styles.stepperRow}>
                  {steps.map((label, idx) => (
                    <View key={label} style={styles.stepItem}>
                      <View style={styles.stepMarker}>
                        {idx === stepIndex ? (
                          <View style={styles.stepCurrentIcon}>
                            {React.createElement(stepIcons[idx], { size: 14, color: '#fff', strokeWidth: 2.5 })}
                          </View>
                        ) : (
                          <View style={[styles.stepDot, idx < stepIndex && styles.stepDotActive]} />
                        )}
                      </View>
                      {idx < steps.length - 1 && (
                        <View style={[styles.stepLine, idx < stepIndex ? styles.stepLineActive : undefined]} />
                      )}
                      <Text
                        style={[
                          styles.stepLabel,
                          idx <= stepIndex ? styles.stepLabelActive : undefined,
                          idx === stepIndex ? styles.stepLabelCurrent : undefined,
                        ]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                        maxFontSizeMultiplier={1.15}
                      >
                        {label}
                      </Text>
                    </View>
                  ))}
                </View>
                <View style={styles.statusMessageContainer}>
                  <Text style={styles.statusMessage}>{getStatusMessage(status)}</Text>
                </View>
              </View>
            )}

            {!isTerminalStatus && (
            <View style={styles.card}>
              <View style={styles.detailsHeader}>
                <Text style={[styles.sectionTitle, styles.detailsSectionTitle]}>Laundry Details</Text>
                <View style={styles.requestDateIndicator}>
                  <CalendarDays size={13} color="#2563eb" />
                  <Text style={styles.requestDateIndicatorText} numberOfLines={1}>
                    {Number.isNaN(new Date(order.booking_date).getTime())
                      ? 'Date unavailable'
                      : new Date(order.booking_date).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                  </Text>
                </View>
              </View>
              <View style={styles.row}><Text style={styles.label}>Request number</Text><Text style={styles.value}>#{bookingId}</Text></View>
              <View style={styles.row}><Text style={styles.label}>Shop</Text><Text style={styles.value}>{order.shop_name}</Text></View>
              <View style={styles.row}><Text style={styles.label}>Service</Text><Text style={styles.value}>{order.service_name || 'Not specified'}</Text></View>
              <View style={styles.row}><Text style={styles.label}>Total amount</Text><Text style={styles.value}>{order.total_amount == null ? 'To be confirmed by shop' : `₱${Number(order.total_amount).toFixed(2)}`}</Text></View>
              {status !== 'cancelled' && hasConfirmedTotal && order.payment_method ? (
                <View style={styles.row}><Text style={styles.label}>Payment</Text><Text style={styles.value}>{getPaymentMethodLabel(order.payment_method)} {order.payment_status ? `(${order.payment_status})` : ''}</Text></View>
              ) : null}
              {status === 'pending' ? (
                <View style={styles.orderActions}>
                  <TouchableOpacity
                    onPress={handleCancel}
                    style={styles.cancelButton}
                  >
                    <Text style={styles.cancelButtonText}>Cancel Booking</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
            )}
          </>
        )}
      </ScrollView>

      {order && !isTerminalStatus ? (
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
                  {hasConfirmedTotal ? `₱${Number(order.total_amount).toFixed(2)}` : 'Pending'}
                </Text>
              </View>

              {status === 'cancelled' ? (
                <Text style={styles.paymentHint}>
                  {isDeclinedRequest
                    ? 'Payment is unavailable for a declined booking.'
                    : 'Payment is unavailable for a cancelled booking.'}
                </Text>
              ) : !hasConfirmedTotal ? (
                <Text style={styles.paymentHint}>Payment options will appear after the shop confirms the total.</Text>
              ) : isPaid ? (
                <Text style={styles.paymentSuccess}>Payment completed.</Text>
              ) : !canSelectPaymentMethod ? (
                <Text style={styles.paymentHint}>Payment is currently being processed.</Text>
              ) : (
                <>
                  {order.payment_method && !isChangingPaymentMethod ? (
                    <View style={styles.paymentMethodSelectionRow}>
                      <View style={styles.paymentMethodIcon}>
                        {isCashPayment ? (
                          <Image
                            source={require('../assets/img/icon/cash-payment.png')}
                            style={styles.cashPaymentIcon}
                            resizeMode="contain"
                            accessibilityLabel="Cash payment"
                          />
                        ) : (
                          <SelectedPaymentIcon size={20} color="#2563eb" strokeWidth={2.2} />
                        )}
                      </View>
                      <View style={styles.paymentMethodCurrent}>
                        <Text style={styles.paymentMethodCurrentLabel}>Selected payment method</Text>
                        <Text style={styles.paymentMethodCurrentValue}>
                          {paymentMethod === 'qrph'
                            ? 'QR Ph'
                            : ['online', 'gcash'].includes(paymentMethod)
                            ? 'GCash via PayMongo'
                            : 'Cash'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.paymentMethodChangeButton}
                        onPress={() => setIsChangingPaymentMethod(true)}
                        accessibilityRole="button"
                      >
                        <Text style={styles.paymentMethodChangeText}>Change</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <>
                      <View style={styles.paymentMethodHeader}>
                        <Text style={styles.paymentMethodTitle}>
                          {isChangingPaymentMethod ? 'Change payment method' : 'Choose payment method'}
                        </Text>
                        {isChangingPaymentMethod ? (
                          <TouchableOpacity
                            style={styles.paymentMethodCancelButton}
                            onPress={() => setIsChangingPaymentMethod(false)}
                            disabled={savingPaymentMethod}
                            accessibilityRole="button"
                          >
                            <Text style={styles.paymentMethodCancelText}>Cancel</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <View style={styles.paymentMethodOptions}>
                        {([
                          { key: 'cash' as const, label: 'Cash', description: 'Pay at the shop.' },
                          { key: 'online' as const, label: 'GCash via PayMongo', description: 'Pay securely with GCash through PayMongo.' },
                          { key: 'qrph' as const, label: 'QR Ph', description: 'Pay at the shop. Staff will open the QR code.' },
                        ]).map(method => {
                          const isSelected = method.key === 'online'
                            ? ['online', 'gcash'].includes(paymentMethod)
                            : method.key === 'qrph'
                              ? paymentMethod === 'qrph'
                              : ['cash', 'cod'].includes(paymentMethod);
                          const MethodIcon = method.key === 'online'
                            ? Smartphone
                            : method.key === 'cash'
                              ? Banknote
                              : null;
                          return (
                            <TouchableOpacity
                              key={method.key}
                              style={[
                                styles.paymentMethodButton,
                                isSelected && styles.paymentMethodButtonSelected,
                                savingPaymentMethod && styles.paymentMethodButtonDisabled,
                              ]}
                              onPress={() => handleSelectPaymentMethod(method.key)}
                              disabled={savingPaymentMethod}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: isSelected, disabled: savingPaymentMethod }}
                            >
                              <View style={[
                                styles.paymentMethodOptionIcon,
                                isSelected && styles.paymentMethodOptionIconSelected,
                              ]}>
                                {method.key === 'cash' ? (
                                  <Image
                                    source={require('../assets/img/icon/cash-payment.png')}
                                    style={styles.cashPaymentIcon}
                                    resizeMode="contain"
                                    accessibilityLabel="Cash payment"
                                  />
                                ) : method.key === 'qrph' ? (
                                  <Image
                                    source={require('../assets/img/icon/qr-ph.png')}
                                    style={styles.qrPhPaymentIcon}
                                    resizeMode="contain"
                                    accessibilityLabel="QR Ph payment"
                                  />
                                ) : MethodIcon ? (
                                  <MethodIcon size={20} color={isSelected ? '#2563eb' : '#64748b'} />
                                ) : null}
                              </View>
                              <View style={styles.paymentMethodOptionCopy}>
                                <Text style={[styles.paymentMethodButtonTitle, isSelected && styles.paymentMethodButtonTitleSelected]}>
                                  {savingPaymentMethod && isSelected ? 'Saving…' : method.label}
                                </Text>
                                <Text style={[styles.paymentMethodDescription, isSelected && styles.paymentMethodDescriptionSelected]}>
                                  {method.description}
                                </Text>
                              </View>
                              {isSelected ? (
                                <View style={styles.paymentMethodCheck}>
                                  <Check size={14} color="#fff" strokeWidth={3} />
                                </View>
                              ) : null}
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </>
                  )}
                  {['online', 'gcash'].includes((order.payment_method || '').toLowerCase()) && !isChangingPaymentMethod ? (
                    <View style={styles.paymentProviderDropdown}>
                      <Text style={styles.paymentProviderLabel}>GCash payment</Text>
                      <View style={styles.paymentProviderOptions}>
                        <TouchableOpacity
                          style={[styles.paymentProviderButton, startingGcashPayment && styles.paymentMethodButtonDisabled]}
                          onPress={handleStartGcashPayment}
                          disabled={startingGcashPayment || savingPaymentMethod}
                          accessibilityRole="button"
                          accessibilityState={{ disabled: startingGcashPayment || savingPaymentMethod }}
                        >
                          {startingGcashPayment ? <ActivityIndicator size="small" color="#1d4ed8" /> : null}
                          <View style={styles.paymentProviderCopy}>
                            <Text style={styles.paymentProviderTitle}>GCash via PayMongo</Text>
                            <Text style={styles.paymentProviderDescription}>
                              Pay the confirmed total securely through PayMongo.
                            </Text>
                          </View>
                          <Text style={styles.paymentProviderChevron}>›</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </>
              )}
            </ScrollView>
          ) : null}
          <View style={styles.paymentDockFooter}>
            <TouchableOpacity
              style={[styles.chatAction, openingChat && styles.paymentMethodButtonDisabled]}
              onPress={openShopChat}
              disabled={openingChat}
              accessibilityRole="button"
              accessibilityLabel={`Message ${order.shop_name}`}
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
                    : order.payment_method
                      ? order.payment_method.toLowerCase() === 'qrph'
                        ? 'QR Ph'
                        : ['gcash', 'online'].includes(order.payment_method.toLowerCase())
                          ? 'GCash via PayMongo'
                          : 'Cash'
                      : 'Payment'}
                </Text>
                <Text style={styles.paymentDockSummarySubtitle}>
                  {hasConfirmedTotal
                    ? `₱${Number(order.total_amount).toFixed(2)}`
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
        visible={gcashCheckout !== null}
        animationType="slide"
        onRequestClose={verifyGcashCheckout}
      >
        <SafeAreaView style={styles.gcashModal}>
          {gcashCheckout ? (
            <WebView
              source={{ uri: gcashCheckout.redirectUrl }}
              onNavigationStateChange={navigationState => handleGcashWebViewNavigation(navigationState.url || '')}
              startInLoadingState
              renderLoading={() => (
                <View style={styles.gcashLoading}>
                  <ActivityIndicator size="large" color="#137cbd" />
                  <Text style={styles.gcashLoadingText}>Loading GCash checkout…</Text>
                </View>
              )}
            />
          ) : null}
          {verifyingGcashPayment ? (
            <View style={styles.gcashVerificationOverlay}>
              <ActivityIndicator size="large" color="#fff" />
              <Text style={styles.gcashVerificationText}>Verifying payment…</Text>
            </View>
          ) : null}
        </SafeAreaView>
      </Modal>


    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 28,
    alignItems: 'center',
    width: 300,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  modalIconCircle: {
    backgroundColor: '#e0f2fe',
    borderRadius: 32,
    width: 64,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  modalIcon: {
    width: 36,
    height: 36,
    tintColor: '#2d79d1',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1e293b',
    marginBottom: 8,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 15,
    color: '#334155',
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 22,
  },
  modalButton: {
    backgroundColor: '#2d79d1',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 32,
    alignItems: 'center',
  },
  modalButtonText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 16,
  },
  reasonInput: {
    width: '100%',
    minHeight: 70,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    padding: 10,
    textAlignVertical: 'top',
    marginBottom: 16,
  },
  reasonActions: { flexDirection: 'row', gap: 8 },
  secondaryModalButton: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 16 },
  secondaryModalButtonText: { color: '#334155', fontWeight: '700' },
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 35, paddingBottom: 15, paddingHorizontal: 15 },
  backButton: { padding: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.2)' },
  backIcon: { width: 24, height: 24, resizeMode: 'contain', tintColor: '#fff' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#fff', flex: 1, textAlign: 'center' },
  content: { flex: 1 },
  contentContainer: { paddingVertical: 4 },
  card: { backgroundColor: '#fff', margin: 16, padding: 16, borderRadius: 12, elevation: 2 },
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
  skeletonBlock: { height: 12, borderRadius: 8, backgroundColor: '#e8eef5', overflow: 'hidden' },
  skeletonShimmer: { position: 'absolute', top: 0, bottom: 0, left: -260, width: 180, backgroundColor: 'rgba(255,255,255,0.7)' },
  skeletonTitle: { width: '42%', height: 16, marginBottom: 18 },
  skeletonStepper: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  skeletonStep: { flex: 1, alignItems: 'center', gap: 8 },
  skeletonDot: { width: 14, height: 14, borderRadius: 7 },
  skeletonStepLabel: { width: '70%' },
  skeletonMessage: { width: '100%', height: 38, borderRadius: 10 },
  skeletonRow: { width: '100%', height: 30, marginBottom: 8 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#1e293b', marginBottom: 12 },
  detailsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  detailsSectionTitle: { flexShrink: 1, marginBottom: 0 },
  requestDateIndicator: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '52%', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 999, backgroundColor: '#eff6ff' },
  requestDateIndicatorText: { flexShrink: 1, color: '#2563eb', fontSize: 10, fontWeight: '700' },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  stepItem: { flex: 1, alignItems: 'center', position: 'relative' },
  stepMarker: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  stepCurrentIcon: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#2d79d1', alignItems: 'center', justifyContent: 'center' },
  stepDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#e2e8f0' },
  stepDotActive: { backgroundColor: '#2d79d1' },
  stepLine: { position: 'absolute', top: 11, left: '50%', right: '-50%', height: 2, backgroundColor: '#e2e8f0', zIndex: 0 },
  stepLineActive: { backgroundColor: '#2d79d1' },
  stepLabel: { width: '100%', marginTop: 6, paddingHorizontal: 1, fontSize: 11, color: '#94a3b8', fontWeight: '600', textAlign: 'center' },
  stepLabelActive: { color: '#1e293b' },
  stepLabelCurrent: { fontSize: 11, fontWeight: '800', color: '#0f172a', marginTop: 6 },
  statusMessageContainer: { backgroundColor: '#f0f9ff', padding: 12, borderRadius: 12, marginTop: 8 },
  statusMessage: { fontSize: 14, color: '#0369a1', textAlign: 'center', fontWeight: '500' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  label: { color: '#64748b', fontSize: 12 },
  value: { color: '#1e293b', fontWeight: '600' },
  paymentMethodTitle: { color: '#1e293b', fontSize: 14, fontWeight: '700' },
  paymentMethodSelectionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#bfdbfe', backgroundColor: '#f8fbff' },
  paymentMethodIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eff6ff' },
  cashPaymentIcon: { width: 24, height: 24 },
  qrPhPaymentIcon: { width: 30, height: 20 },
  qrPhModalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  qrPhModalCard: { width: '100%', maxWidth: 360, borderRadius: 18, backgroundColor: '#fff', padding: 22, alignItems: 'center' },
  qrPhModalTitle: { color: '#1e293b', fontSize: 18, fontWeight: '800', textAlign: 'center' },
  qrPhModalAmount: { color: '#1d4ed8', fontSize: 24, fontWeight: '800', marginTop: 6 },
  qrPhModalImage: { width: 250, height: 250, marginVertical: 16 },
  qrPhModalStatus: { color: '#64748b', fontSize: 13, textAlign: 'center', marginBottom: 10 },
  qrPhModalCountdown: { color: '#b45309', fontSize: 14, fontWeight: '800', marginBottom: 8 },
  qrPhModalExpired: { color: '#dc2626', fontSize: 14, fontWeight: '800', marginBottom: 8 },
  qrPhModalDownloadButton: { width: '100%', borderWidth: 1, borderColor: '#93c5fd', backgroundColor: '#eff6ff', borderRadius: 10, paddingVertical: 11, alignItems: 'center', justifyContent: 'center', marginTop: 4, flexDirection: 'row', gap: 8 },
  qrPhModalButtonDisabled: { opacity: 0.55 },
  qrPhModalDownloadText: { color: '#1d4ed8', fontSize: 13, fontWeight: '800' },
  qrPhModalCloseButton: { marginTop: 16, backgroundColor: '#2563eb', borderRadius: 10, paddingVertical: 11, paddingHorizontal: 28 },
  qrPhModalCloseText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  paymentMethodCurrent: { flex: 1 },
  paymentMethodCurrentLabel: { color: '#64748b', fontSize: 11, fontWeight: '600', marginBottom: 3 },
  paymentMethodCurrentValue: { color: '#1e293b', fontSize: 14, fontWeight: '800' },
  paymentMethodHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  paymentMethodChangeButton: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 9, backgroundColor: '#2563eb' },
  paymentMethodChangeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  paymentMethodCancelButton: { paddingVertical: 8, paddingHorizontal: 10 },
  paymentMethodCancelText: { color: '#2563eb', fontSize: 13, fontWeight: '700' },
  paymentMethodOptions: { gap: 8 },
  paymentMethodButton: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 72, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 12, padding: 12, backgroundColor: '#fff' },
  paymentMethodButtonSelected: { borderWidth: 2, borderColor: '#2d79d1', backgroundColor: '#eff6ff' },
  paymentMethodOptionIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f5f9' },
  paymentMethodOptionIconSelected: { backgroundColor: '#dbeafe' },
  paymentMethodOptionCopy: { flex: 1 },
  paymentMethodCheck: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563eb' },
  paymentMethodButtonDisabled: { opacity: 0.6 },
  paymentMethodButtonTitle: { color: '#1e293b', fontSize: 14, fontWeight: '700' },
  paymentMethodButtonTitleSelected: { color: '#1d4ed8' },
  paymentMethodDescription: { color: '#64748b', fontSize: 12, marginTop: 3 },
  paymentMethodDescriptionSelected: { color: '#1e40af' },
  paymentProviderDropdown: { marginTop: 12, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: '#93c5fd' },
  paymentProviderLabel: { color: '#475569', fontSize: 12, fontWeight: '700', marginBottom: 6 },
  paymentProviderOptions: { gap: 10 },
  paymentProviderButton: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 72, borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 12, padding: 12, backgroundColor: '#f8fbff', shadowColor: '#1e3a8a', shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  paymentProviderButtonDisabled: { opacity: 0.6 },
  paymentProviderCopy: { flex: 1 },
  paymentProviderTitle: { color: '#1e3a8a', fontSize: 14, fontWeight: '700' },
  paymentProviderDescription: { color: '#64748b', fontSize: 12, marginTop: 3 },
  paymentProviderChevron: { color: '#1d4ed8', fontSize: 24, lineHeight: 26 },
  paymentHint: { marginTop: 12, color: '#64748b', fontSize: 13, lineHeight: 19 },
  paymentSuccess: { marginTop: 12, color: '#15803d', fontWeight: '700' },
  cancelButton: { paddingVertical: 10, paddingHorizontal: 14, backgroundColor: '#ef4444', borderRadius: 8 },
  cancelButtonText: { color: '#fff', fontWeight: '700' },
  orderActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 },
  gcashModal: { flex: 1, backgroundColor: '#fff' },
  gcashLoading: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  gcashLoadingText: { marginTop: 8, color: '#334155' },
  gcashVerificationOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15, 23, 42, 0.72)' },
  gcashVerificationText: { marginTop: 10, color: '#fff', fontWeight: '700' },
});

export default WalkInBookingDetails;
