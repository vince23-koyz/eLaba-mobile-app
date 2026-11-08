import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/Navigator';
import { api, API_ENDPOINTS, selectLaundryRequestPaymentMethod } from '../config/api';
import { useAlert } from '../context/AlertContext';
import paymongoService from '../services/paymongoService';
import { WebView } from 'react-native-webview';

type Props = NativeStackScreenProps<RootStackParamList, 'DeliveryBookingDetails'>;

type Booking = {
  booking_id: number;
  booking_status: string;
  delivery_status?: string;
  estimated_delivery_time?: string;
  requested_delivery_address?: string;
  total_amount: number | null;
  shop_name: string;
  service_name?: string;
  price_confirmation_status?: string | null;
  payment_method?: string;
  payment_status?: string;
};

const steps = [
  { key: 'ready_for_delivery', label: 'Ready' },
  { key: 'out_for_delivery', label: 'On the way' },
  { key: 'delivered', label: 'Delivered' },
];

const normalizeStatus = (value?: string) => {
  const status = (value || '').toLowerCase().replace(/ /g, '_');
  if (status === 'out_for_delivery') {
    return status;
  }
  if (status === 'delivered') {
    return status;
  }
  if (status === 'ready_for_delivery') {
    return status;
  }
  if (status === 'cancelled') {
    return status;
  }
  return 'not_ready';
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

const DeliveryBookingDetails: React.FC<Props> = ({ route, navigation }) => {
  const { bookingId } = route.params;
  const { showAlert } = useAlert();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [startingPayment, setStartingPayment] = useState(false);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [savingPaymentMethod, setSavingPaymentMethod] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const isVerifyingPayment = useRef(false);

  const fetchDetails = useCallback(async (silent = false) => {
    try {
      if (!silent) {
        setLoading(true);
      }
      const bookingResponse = await api.get(`${API_ENDPOINTS.BOOKINGS.BASE}/${bookingId}`);
      const payload = bookingResponse?.data;
      const bookingData = payload?.booking_id ? payload : payload?.data;
      setBooking(bookingData?.booking_id ? bookingData : null);
    } catch (error: any) {
      if (!silent) {
        showAlert(
          'Error',
          error?.response?.data?.message || 'Failed to load delivery progress.',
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

  const status = normalizeStatus(booking?.delivery_status);
  const activeStep = steps.findIndex(step => step.key === status);
  const paymentMethod = String(booking?.payment_method || '').toLowerCase();
  const paymentStatus = String(booking?.payment_status || '').toLowerCase();
  const hasConfirmedTotal = Boolean(
    booking?.total_amount != null &&
    Number.isFinite(Number(booking.total_amount)) &&
    Number(booking.total_amount) > 0 &&
    ['confirmed', 'awaiting_customer', 'accepted', 'declined']
      .includes(String(booking.price_confirmation_status || '').toLowerCase()),
  );
  const canPayOnline = hasConfirmedTotal &&
    status === 'delivered' &&
    ['online', 'gcash'].includes(paymentMethod) &&
    !['paid', 'success', 'succeeded', 'completed'].includes(paymentStatus) &&
    !['cancelled', 'canceled', 'declined', 'rejected']
      .includes(String(booking?.booking_status || '').toLowerCase());
  const hasActiveGcashCheckout = paymentMethod === 'gcash' && paymentStatus === 'pending';
  const canSelectPaymentMethod = hasConfirmedTotal &&
    status === 'delivered' &&
    !['paid', 'success', 'succeeded', 'completed'].includes(paymentStatus) &&
    !hasActiveGcashCheckout &&
    !['cancelled', 'canceled', 'declined', 'rejected']
      .includes(String(booking?.booking_status || '').toLowerCase());

  const selectPaymentMethod = async (method: 'cash' | 'online') => {
    if (!booking || !canSelectPaymentMethod || savingPaymentMethod) {
      return;
    }
    setSavingPaymentMethod(true);
    try {
      await selectLaundryRequestPaymentMethod(booking.booking_id, method);
      await fetchDetails(true);
      showAlert(
        'Payment method saved',
        method === 'cash'
          ? 'Cash selected. The shop will confirm payment after receiving the cash.'
          : 'Online payment selected. You can now pay with GCash.',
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
    if (path.endsWith('/api/payments/gcash/checkout/success')) {
      verifyGcashPayment();
    } else if (path.endsWith('/api/payments/gcash/checkout/cancel')) {
      verifyGcashPayment();
    }
  };

  const statusMessage = status === 'cancelled'
    ? 'This pickup was cancelled. No delivery will take place.'
    : status === 'ready_for_delivery'
      ? 'Your laundry is ready for delivery.'
      : status === 'out_for_delivery'
        ? 'Your laundry is on the way.'
        : status === 'delivered'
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
        <Text style={styles.headerTitle}>Delivery Progress #{bookingId}</Text>
        <View style={styles.headerSpacer} />
      </LinearGradient>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2d79d1" />
        </View>
      ) : !booking ? (
        <View style={styles.card}>
          <Text style={styles.value}>Delivery booking not found.</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.content}
          contentContainerStyle={styles.contentContainer}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Delivery Progress</Text>
            <View style={styles.stepper}>
              {steps.map((step, index) => (
                <View style={styles.stepItem} key={step.key}>
                  <View style={[styles.dot, activeStep >= 0 && index <= activeStep && styles.activeDot]} />
                  {index < steps.length - 1 && (
                    <View style={[styles.line, activeStep >= 0 && index < activeStep && styles.activeLine]} />
                  )}
                  <Text style={[styles.stepLabel, activeStep >= 0 && index <= activeStep && styles.activeLabel]}>
                    {step.label}
                  </Text>
                </View>
              ))}
            </View>
            <Text style={styles.message}>{statusMessage}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Delivery Details</Text>
            <Detail label="Shop" value={booking.shop_name} />
            <Detail label="Service" value={booking.service_name || 'Laundry service'} />
            <Detail label="Delivery address" value={booking.requested_delivery_address || 'Not specified'} />
            <Detail label="Estimated delivery time" value={formatTime(booking.estimated_delivery_time)} />
            <Detail
              label="Final amount"
              value={booking.total_amount == null ? 'Awaiting final amount confirmation' : `₱${Number(booking.total_amount).toFixed(2)}`}
            />
            {hasConfirmedTotal && booking.payment_method ? (
              <>
                <Detail
                  label="Payment"
                  value={paymentMethod === 'cod' || paymentMethod === 'cash'
                    ? paymentStatus === 'paid'
                      ? 'Cash on delivery (Paid)'
                      : status === 'delivered'
                        ? 'Cash on delivery — awaiting shop confirmation'
                        : 'Cash on delivery — pay upon delivery'
                    : `${paymentMethod === 'gcash' ? 'GCash via PayMongo' : 'Online Payment'}${paymentStatus ? ` (${paymentStatus})` : ''}`}
                />
                {canPayOnline ? (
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
                {paymentStatus === 'paid' ? (
                  <Text style={styles.paymentSuccess}>Payment received.</Text>
                ) : null}
              </>
            ) : null}
            {canSelectPaymentMethod ? (
              <View style={styles.paymentMethodSection}>
                <Text style={styles.paymentMethodTitle}>
                  {booking.payment_method ? 'Change payment method' : 'Choose payment method'}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.paymentMethodButton,
                    ['cod', 'cash'].includes(paymentMethod) && styles.paymentMethodButtonSelected,
                    savingPaymentMethod && styles.paymentButtonDisabled,
                  ]}
                  onPress={() => selectPaymentMethod('cash')}
                  disabled={savingPaymentMethod}
                  accessibilityRole="radio"
                  accessibilityState={{
                    selected: ['cod', 'cash'].includes(paymentMethod),
                    disabled: savingPaymentMethod,
                  }}
                >
                  <Text style={styles.paymentMethodButtonTitle}>Cash on Delivery (COD)</Text>
                  <Text style={styles.paymentMethodDescription}>Pay the shop in cash upon delivery.</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.paymentMethodButton,
                    ['online', 'gcash'].includes(paymentMethod) && styles.paymentMethodButtonSelected,
                    savingPaymentMethod && styles.paymentButtonDisabled,
                  ]}
                  onPress={() => selectPaymentMethod('online')}
                  disabled={savingPaymentMethod}
                  accessibilityRole="radio"
                  accessibilityState={{
                    selected: ['online', 'gcash'].includes(paymentMethod),
                    disabled: savingPaymentMethod,
                  }}
                >
                  <Text style={styles.paymentMethodButtonTitle}>Online Payment</Text>
                  <Text style={styles.paymentMethodDescription}>Pay the confirmed total with GCash.</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {!hasConfirmedTotal ? (
              <Text style={styles.paymentHint}>Payment options will appear after the shop confirms the total and delivers your laundry.</Text>
            ) : status !== 'delivered' && paymentStatus !== 'paid' ? (
              <Text style={styles.paymentHint}>Payment options will be available after your laundry is delivered.</Text>
            ) : null}
          </View>
        </ScrollView>
      )}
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

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 35, paddingBottom: 15, paddingHorizontal: 15 },
  backButton: { padding: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.2)' },
  backIcon: { width: 24, height: 24, resizeMode: 'contain', tintColor: '#fff' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#fff', flex: 1, textAlign: 'center' },
  headerSpacer: { width: 40 },
  content: { flex: 1 },
  contentContainer: { paddingVertical: 1, paddingBottom: 32 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card: { backgroundColor: '#fff', margin: 16, padding: 16, borderRadius: 12, elevation: 2 },
  sectionTitle: { color: '#1e293b', fontSize: 16, fontWeight: '700', marginBottom: 14 },
  stepper: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  stepItem: { flex: 1, alignItems: 'center', position: 'relative' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#e2e8f0' },
  activeDot: { backgroundColor: '#2d79d1' },
  line: { position: 'absolute', top: 5, left: '50%', right: '-50%', height: 2, backgroundColor: '#e2e8f0' },
  activeLine: { backgroundColor: '#2d79d1' },
  stepLabel: { marginTop: 7, color: '#94a3b8', fontSize: 11, fontWeight: '600', textAlign: 'center' },
  activeLabel: { color: '#1e293b' },
  message: { marginTop: 16, padding: 12, borderRadius: 10, backgroundColor: '#f0f9ff', color: '#0369a1', textAlign: 'center' },
  paymentButton: { marginTop: 14, minHeight: 48, borderRadius: 10, backgroundColor: '#2d79d1', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  paymentButtonDisabled: { opacity: 0.65 },
  paymentButtonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  paymentSuccess: { marginTop: 12, color: '#15803d', fontWeight: '700' },
  paymentMethodSection: { marginTop: 16, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 14 },
  paymentMethodTitle: { color: '#1e293b', fontSize: 15, fontWeight: '700', marginBottom: 10 },
  paymentMethodButton: { marginTop: 8, minHeight: 66, borderRadius: 10, borderWidth: 1, borderColor: '#cbd5e1', padding: 12, justifyContent: 'center' },
  paymentMethodButtonSelected: { borderColor: '#2d79d1', backgroundColor: '#eff6ff' },
  paymentMethodButtonTitle: { color: '#1e293b', fontSize: 14, fontWeight: '700' },
  paymentMethodDescription: { marginTop: 4, color: '#64748b', fontSize: 12 },
  paymentHint: { marginTop: 12, color: '#64748b', fontSize: 13, lineHeight: 19 },
  checkoutModal: { flex: 1, backgroundColor: '#fff' },
  checkoutHeader: { height: 44, alignItems: 'flex-end', justifyContent: 'center', paddingHorizontal: 16 },
  checkoutCloseText: { color: '#137cbd', fontSize: 15, fontWeight: '700' },
  checkoutLoading: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  checkoutLoadingText: { marginTop: 8, color: '#334155' },
  verificationOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15, 23, 42, 0.75)' },
  verificationText: { marginTop: 10, color: '#fff', fontWeight: '600' },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: 9, gap: 12 },
  label: { color: '#64748b', fontSize: 12, flex: 1 },
  value: { color: '#1e293b', fontWeight: '600', textAlign: 'right', flex: 2 },
});

export default DeliveryBookingDetails;
