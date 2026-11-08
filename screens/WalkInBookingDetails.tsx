import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, SafeAreaView, TouchableOpacity, Image, Animated, Easing, Modal, ActivityIndicator } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/Navigator';
import axios from 'axios';
import { api, API_ENDPOINTS, setBaseOrigin, FALLBACK_ORIGINS, selectWalkInPaymentMethod } from '../config/api';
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
  shop_name: string;
  customer_id: number;
  payment_method?: string;
  payment_status?: string;
};

const isGcash = (order: Order) => (order.payment_method || '').toLowerCase() === 'gcash';

function getPaymentMethodLabel(method?: string) {
  const normalized = String(method || '').trim().toLowerCase();
  if (normalized === 'cod') return 'Cash on Delivery';
  if (normalized === 'online') return 'Online Payment';
  if (normalized === 'gcash') return 'GCash via PayMongo';
  if (normalized === 'cash') return 'Cash';
  return method || 'Not selected';
}

type Props = NativeStackScreenProps<RootStackParamList, 'WalkInBookingDetails'>;

const WalkInBookingDetails: React.FC<Props> = ({ route, navigation }) => {
  const { bookingId } = route.params;
  const { showAlert } = useAlert();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [savingPaymentMethod, setSavingPaymentMethod] = useState(false);
  const [startingGcashPayment, setStartingGcashPayment] = useState(false);
  const [verifyingGcashPayment, setVerifyingGcashPayment] = useState(false);
  const [gcashCheckout, setGcashCheckout] = useState<{ paymentIntentId: string; redirectUrl: string } | null>(null);
  const { userData } = useUserData();
  const skeletonShimmer = useRef(new Animated.Value(0)).current;
  const verifyingGcashRef = useRef(false);
  const skeletonTranslate = skeletonShimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [-260, 260],
  });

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
    if (s.includes('pending')) return 'pending';
    if (s.includes('confirm')) return 'confirmed';
    if (s.includes('progress') || s.includes('process')) return 'processing';
    if (s.includes('complete')) return 'completed';
    if (s.includes('cancel')) return 'cancelled';
    return 'pending';
  };

  type WalkInStep = 'pending' | 'confirmed' | 'processing' | 'completed' | 'cancelled';
  const status = normalizeStatus(order?.booking_status || 'pending') as WalkInStep;
  const steps = ['Pending', 'Confirmed', 'Processing', 'Completed'];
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
  const canSelectPaymentMethod = !paymentStatus || ['pending', 'failed', 'cancelled'].includes(paymentStatus);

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
          const msg = e?.response?.data?.message || 'Failed to load order';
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
  );

  const handleCancel = () => {
    if (!order) return;
    if (status !== 'pending') {
      showAlert('Not allowed', 'You can only cancel a booking while it is pending staff confirmation.', undefined, 'warning');
      return;
    }
    showAlert(
      'Cancel Booking',
      `Are you sure you want to cancel Order #${order.booking_id}?`,
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Yes, Cancel',
          style: 'destructive',
          primary: true,
          onPress: async () => {
            try {
              const response = await api.patch(`${API_ENDPOINTS.BOOKINGS.BASE}/${order.booking_id}/status`, {
                status: 'cancelled',
                customer_id: order.customer_id,
              });
              setOrder({ ...order, booking_status: 'cancelled' as any });
              if (isGcash(order)) {
                const refundStatus = String(response.data?.refund?.status || '').toLowerCase();
                const refundError = response.data?.refund_error;
                const paymentIsConfirmed = ['paid', 'success', 'succeeded', 'completed']
                  .includes((order.payment_status || '').toLowerCase());
                let refundMessage: string;
                if (refundError) {
                  refundMessage = `Your booking was cancelled, but the refund could not be queued: ${refundError} If GCash charged you, contact support with your booking number.`;
                } else if (refundStatus === 'pending' && !paymentIsConfirmed) {
                  refundMessage = 'Your refund request is queued and waiting for PayMongo to confirm the payment. Check Refunds for updates.';
                } else if (refundStatus === 'failed') {
                  refundMessage = 'Your booking was cancelled, but the automatic refund failed to start. Check Refunds for its status.';
                } else if (refundStatus === 'succeeded') {
                  refundMessage = 'Your booking was cancelled and the GCash refund succeeded.';
                } else if (refundStatus) {
                  refundMessage = 'Your booking was cancelled and the automatic GCash refund is being processed. Check Refunds for its status.';
                } else {
                  refundMessage = 'Your booking was cancelled. No refund request was created. If GCash charged you, contact support with your booking number.';
                }
                showAlert(
                  'Booking Cancelled',
                  refundMessage,
                  [
                    { text: 'Done', style: 'cancel', onPress: () => navigation.goBack() },
                    { text: 'View Refunds', primary: true, onPress: () => navigation.navigate('Transaction', { initialTab: 'refunds' }) },
                  ],
                  'success'
                );
              } else {
                showAlert('Cancelled', 'Your booking has been cancelled.', [
                  { text: 'OK', primary: true, onPress: () => navigation.goBack() }
                ], 'success');
              }
            } catch (e: any) {
              showAlert('Error', e?.response?.data?.message || 'Failed to cancel booking', undefined, 'error');
            }
          },
        },
      ],
      'confirm'
    );
  };

  const handleSelectPaymentMethod = async (paymentMethod: 'cash' | 'online') => {
    if (!order || savingPaymentMethod || !hasConfirmedTotal) return;
    if (
      paymentMethod === 'online' &&
      order.payment_method === 'gcash' &&
      String(order.payment_status || '').toLowerCase() === 'pending'
    ) {
      return;
    }

    setSavingPaymentMethod(true);
    try {
      const response = await selectWalkInPaymentMethod(order.booking_id, paymentMethod);
      const savedPaymentMethod = response.data?.payment_method || paymentMethod;
      setOrder(previous => previous
        ? { ...previous, payment_method: savedPaymentMethod, payment_status: 'pending' }
        : previous);
      if (paymentMethod === 'online') {
        return;
      }
      showAlert('Payment method saved', 'Cash has been selected for this order.', undefined, 'success');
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
    if (!userData.customerName?.trim() || !userData.customerEmail?.trim() || !userData.customerPhone?.trim()) {
      showAlert(
        'Customer information needed',
        'Please make sure your name, email, and phone number are saved in your profile before paying with GCash.',
        undefined,
        'warning',
      );
      return;
    }

    setStartingGcashPayment(true);
    try {
      const amount = Number(order.total_amount);
      const result = await paymongoService.createWalkInGCashPayment(
        order.booking_id,
        amount,
        `eLaba - ${order.shop_name} - Laundry service (Walk in)`,
        {
          name: `${userData.customerName} ${userData.customerLastName || ''}`.trim(),
          email: userData.customerEmail,
          phone: userData.customerPhone,
        },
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
        <Text style={styles.headerTitle}>Laundry Progress #{bookingId}</Text>
        <View style={{ width: 40 }} />
      </LinearGradient>

      {loading ? (
        renderLoadingSkeleton()
      ) : !order ? (
        <View style={styles.card}><Text>Order not found</Text></View>
      ) : status !== 'cancelled' && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Laundry Progress</Text>
          <View style={styles.stepperRow}>
            {steps.map((label, idx) => (
              <View key={label} style={styles.stepItem}>
                <View
                  style={[
                    styles.stepDot,
                    idx <= stepIndex ? styles.stepDotActive : undefined,
                    idx === stepIndex ? styles.stepDotCurrent : undefined,
                  ]}
                />
                {idx < steps.length - 1 && (
                  <View style={[styles.stepLine, idx < stepIndex ? styles.stepLineActive : undefined]} />
                )}
                <Text
                  style={[
                    styles.stepLabel,
                    idx <= stepIndex ? styles.stepLabelActive : undefined,
                    idx === stepIndex ? styles.stepLabelCurrent : undefined,
                  ]}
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

      {order && (
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Order Details</Text>
        <View style={styles.row}><Text style={styles.label}>Shop</Text><Text style={styles.value}>{order.shop_name}</Text></View>
        <View style={styles.row}><Text style={styles.label}>Service</Text><Text style={styles.value}>{order.service_name || 'Not specified'}</Text></View>
        <View style={styles.row}><Text style={styles.label}>Request date</Text><Text style={styles.value}>{new Date(order.booking_date).toLocaleDateString()}</Text></View>
        <View style={styles.row}><Text style={styles.label}>Total amount</Text><Text style={styles.value}>{order.total_amount == null ? 'To be confirmed by shop' : `₱${Number(order.total_amount).toFixed(2)}`}</Text></View>
        {/* Hide payment info when cancelled */}
        {status !== 'cancelled' && hasConfirmedTotal && order.payment_method ? (
          <View style={styles.row}><Text style={styles.label}>Payment</Text><Text style={styles.value}>{getPaymentMethodLabel(order.payment_method)} {order.payment_status ? `(${order.payment_status})` : ''}</Text></View>
        ) : null}
        {status !== 'cancelled' && hasConfirmedTotal && canSelectPaymentMethod && (
          <View style={styles.paymentMethodSection}>
            <Text style={styles.paymentMethodTitle}>
              {order.payment_method ? 'Change payment method' : 'Choose payment method'}
            </Text>
            <View style={styles.paymentMethodOptions}>
              {([
                { key: 'cash' as const, label: 'Cash', description: 'Pay at the shop.' },
                { key: 'online' as const, label: 'Online Payment', description: 'Choose an online payment provider.' },
              ]).map(method => {
                const isSelected = method.key === 'online'
                  ? ['online', 'gcash'].includes((order.payment_method || '').toLowerCase())
                  : order.payment_method === method.key;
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
                    <Text style={[styles.paymentMethodButtonTitle, isSelected && styles.paymentMethodButtonTitleSelected]}>
                      {savingPaymentMethod && isSelected ? 'Saving…' : method.label}
                    </Text>
                    <Text style={[styles.paymentMethodDescription, isSelected && styles.paymentMethodDescriptionSelected]}>
                      {method.description}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {['online', 'gcash'].includes((order.payment_method || '').toLowerCase()) && (
              <View style={styles.paymentProviderDropdown}>
                <Text style={styles.paymentProviderLabel}>Online payment provider</Text>
                <TouchableOpacity
                  style={[styles.paymentProviderButton, startingGcashPayment && styles.paymentMethodButtonDisabled]}
                  onPress={handleStartGcashPayment}
                  disabled={startingGcashPayment || savingPaymentMethod}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: startingGcashPayment || savingPaymentMethod }}
                >
                  {startingGcashPayment ? (
                    <ActivityIndicator size="small" color="#1d4ed8" />
                  ) : null}
                  <View style={styles.paymentProviderCopy}>
                    <Text style={styles.paymentProviderTitle}>GCash via PayMongo</Text>
                    <Text style={styles.paymentProviderDescription}>
                      Pay the confirmed total securely through PayMongo.
                    </Text>
                  </View>
                  <Text style={styles.paymentProviderChevron}>›</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Actions */}
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          {status === 'pending' && (
            <TouchableOpacity
              onPress={handleCancel}
              style={{ paddingVertical: 10, paddingHorizontal: 14, backgroundColor: '#ef4444', borderRadius: 8 }}
            >
              <Text style={{ color: '#fff', fontWeight: '700' }}>Cancel Booking</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
      )}

      <Modal
        visible={gcashCheckout !== null}
        animationType="slide"
        onRequestClose={verifyGcashCheckout}
      >
        <SafeAreaView style={styles.gcashModal}>
          <View style={styles.gcashModalHeader}>
            <TouchableOpacity
              style={styles.gcashCloseButton}
              onPress={verifyGcashCheckout}
              disabled={verifyingGcashPayment}
              accessibilityRole="button"
              accessibilityLabel="Verify payment and close checkout"
            >
              <Text style={styles.gcashCloseText}>Close</Text>
            </TouchableOpacity>
            <Text style={styles.gcashModalTitle}>GCash via PayMongo</Text>
            <View style={styles.gcashHeaderSpacer} />
          </View>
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
  card: { backgroundColor: '#fff', margin: 16, padding: 16, borderRadius: 12, elevation: 2 },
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
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  stepItem: { flex: 1, alignItems: 'center', position: 'relative' },
  stepDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#e2e8f0' },
  stepDotActive: { backgroundColor: '#2d79d1' },
  stepDotCurrent: { width: 16, height: 16, borderRadius: 8 },
  stepLine: { position: 'absolute', top: 5, left: '50%', right: '-50%', height: 2, backgroundColor: '#e2e8f0' },
  stepLineActive: { backgroundColor: '#2d79d1' },
  stepLabel: { marginTop: 6, fontSize: 11, color: '#94a3b8', fontWeight: '600' },
  stepLabelActive: { color: '#1e293b' },
  stepLabelCurrent: { fontSize: 15, fontWeight: '800', color: '#0f172a', marginTop: 4 },
  statusMessageContainer: { backgroundColor: '#f0f9ff', padding: 12, borderRadius: 12, marginTop: 8 },
  statusMessage: { fontSize: 14, color: '#0369a1', textAlign: 'center', fontWeight: '500' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  label: { color: '#64748b', fontSize: 12 },
  value: { color: '#1e293b', fontWeight: '600' },
  paymentMethodSection: { marginTop: 12, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 12 },
  paymentMethodTitle: { color: '#1e293b', fontSize: 14, fontWeight: '700', marginBottom: 8 },
  paymentMethodOptions: { gap: 8 },
  paymentMethodButton: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, padding: 12, backgroundColor: '#fff' },
  paymentMethodButtonSelected: { borderColor: '#2d79d1', backgroundColor: '#eff6ff' },
  paymentMethodButtonDisabled: { opacity: 0.6 },
  paymentMethodButtonTitle: { color: '#1e293b', fontSize: 14, fontWeight: '700' },
  paymentMethodButtonTitleSelected: { color: '#1d4ed8' },
  paymentMethodDescription: { color: '#64748b', fontSize: 12, marginTop: 3 },
  paymentMethodDescriptionSelected: { color: '#1e40af' },
  paymentProviderDropdown: { marginTop: 12, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: '#93c5fd' },
  paymentProviderLabel: { color: '#475569', fontSize: 12, fontWeight: '700', marginBottom: 6 },
  paymentProviderButton: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 10, padding: 12, backgroundColor: '#f8fbff' },
  paymentProviderCopy: { flex: 1 },
  paymentProviderTitle: { color: '#1e3a8a', fontSize: 14, fontWeight: '700' },
  paymentProviderDescription: { color: '#64748b', fontSize: 12, marginTop: 3 },
  paymentProviderChevron: { color: '#1d4ed8', fontSize: 24, lineHeight: 26 },
  gcashModal: { flex: 1, backgroundColor: '#fff' },
  gcashModalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 16, backgroundColor: '#2d79d1' },
  gcashCloseButton: { width: 52, paddingVertical: 6 },
  gcashCloseText: { color: '#fff', fontWeight: '700' },
  gcashModalTitle: { flex: 1, color: '#fff', fontWeight: '700', fontSize: 16, textAlign: 'center' },
  gcashHeaderSpacer: { width: 52 },
  gcashLoading: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  gcashLoadingText: { marginTop: 8, color: '#334155' },
  gcashVerificationOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15, 23, 42, 0.72)' },
  gcashVerificationText: { marginTop: 10, color: '#fff', fontWeight: '700' },
});

export default WalkInBookingDetails;
