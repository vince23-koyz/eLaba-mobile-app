import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/Navigator';
import { api, API_ENDPOINTS } from '../config/api';
import { useAlert } from '../context/AlertContext';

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
      if (!silent) setLoading(false);
    }
  }, [bookingId, showAlert]);

  useEffect(() => {
    fetchDetails();
    const intervalId = setInterval(() => fetchDetails(true), 5000);
    return () => clearInterval(intervalId);
  }, [fetchDetails]);

  const status = normalizeStatus(booking?.delivery_status);
  const activeStep = steps.findIndex(step => step.key === status);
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
          </View>
        </ScrollView>
      )}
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
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: 9, gap: 12 },
  label: { color: '#64748b', fontSize: 12, flex: 1 },
  value: { color: '#1e293b', fontWeight: '600', textAlign: 'right', flex: 2 },
});

export default DeliveryBookingDetails;
