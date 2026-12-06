import { Animated, Easing, StyleSheet, Text, View, ScrollView, TouchableOpacity, Image, RefreshControl, TextInput, type StyleProp, type TextStyle } from 'react-native'
import React, { useEffect, useState, useCallback, useRef } from 'react'
import LinearGradient from 'react-native-linear-gradient'
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/Navigator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, API_ENDPOINTS } from '../config/api';
import { useUserData } from '../hook/useUserData';
import { Icons } from '../components/Icons';

type Order = {
  booking_id: number;
  booking_type: string;
  booking_date: string;
  pickup_date?: string;
  booking_status: string;
  total_amount: number;
  shop_id: number;
  shop_name: string;
  customer_id: number;
  service_name?: string;
  payment_method?: string;
  payment_status?: string;
  date?: string; // payment date
};

function HighlightedText({
  text,
  query,
  style,
  numberOfLines,
}: {
  text: string;
  query: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    return <Text style={style} numberOfLines={numberOfLines}>{text}</Text>;
  }

  const lowerText = text.toLowerCase();
  const lowerQuery = normalizedQuery.toLowerCase();
  const parts: React.ReactNode[] = [];
  let startIndex = 0;
  let matchIndex = lowerText.indexOf(lowerQuery);

  while (matchIndex >= 0) {
    if (matchIndex > startIndex) {
      parts.push(text.slice(startIndex, matchIndex));
    }
    parts.push(
      <Text key={`${matchIndex}-${text}`} style={styles.searchHighlight}>
        {text.slice(matchIndex, matchIndex + normalizedQuery.length)}
      </Text>
    );
    startIndex = matchIndex + normalizedQuery.length;
    matchIndex = lowerText.indexOf(lowerQuery, startIndex);
  }

  if (startIndex < text.length) {
    parts.push(text.slice(startIndex));
  }

  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts}
    </Text>
  );
}

export default function TransactionHistory() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const shimmerAnim = useRef(new Animated.Value(0)).current;
  const shimmerTranslate = shimmerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-220, 220],
  });
  const { userData } = useUserData();
  const customerFullName = [userData.customerName, userData.customerLastName].filter(Boolean).join(' ');

  useEffect(() => {
    AsyncStorage.getItem('customerId').then(id => {
      if (id) setCustomerId(parseInt(id));
    });
  }, []);

  useEffect(() => {
    shimmerAnim.setValue(0);
    Animated.loop(
      Animated.timing(shimmerAnim, {
        toValue: 1,
        duration: 1400,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();
  }, [shimmerAnim]);

  const fetchOrders = useCallback(async (showLoading = true) => {
    if (!customerId) return;
    try {
      if (showLoading) setLoading(true);
      setError(null);
      const res = await api.get(API_ENDPOINTS.BOOKINGS.BASE, { params: { customer_id: customerId } });
      const list: Order[] = Array.isArray(res.data) ? res.data : [];
      const historyOrders = list.filter(order => {
        const status = (order.booking_status || '').trim().toLowerCase();
        return status === 'completed' || status === 'cancelled';
      });
      setOrders(historyOrders);
      if (!Array.isArray(res.data)) {
        setError('Failed to load transactions');
      }
    } catch (e) {
      setOrders([]);
      setError('Failed to load transactions');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const onRefresh = async () => {
    setRefreshing(true);
    await fetchOrders();
    setRefreshing(false);
  };

  const formatDate = (d?: string) => {
    if (!d) return '-';
    try {
      return new Date(d).toLocaleDateString();
    } catch { return d; }
  };

  const formatAmount = (n?: number) => n != null ? `₱${Number(n).toFixed(2)}` : '-';

  const getScheduledDate = (order: Order) => {
    const isPickup = ['pick up', 'pickup'].includes((order.booking_type || '').toLowerCase());
    return (isPickup ? order.pickup_date : order.booking_date) || order.booking_date || order.pickup_date;
  };


  const getTime = (o: Order) => {
    const d = o.date || getScheduledDate(o);
    const t = d ? Date.parse(d) : NaN;
    return Number.isNaN(t) ? 0 : t;
  };
  const sortedOrders = [...orders].sort((a, b) => getTime(b) - getTime(a));
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredOrders = sortedOrders.filter(order => {
    if (!normalizedSearch) return true;
    return [
      String(order.booking_id),
      order.shop_name,
      order.service_name,
      order.booking_type,
      order.booking_status,
    ].some(value => String(value || '').toLowerCase().includes(normalizedSearch));
  });

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={["#2d79d1"]} />}
    >
      <LinearGradient
        colors={['#a2fff4', '#96bcff']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.gradientBackground}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Image source={require('../assets/img/icon/back.png')} style={styles.backIcon} />
          </TouchableOpacity>
          <Text style={styles.title}>Transaction History</Text>
        </View>
        <View style={styles.form}>
          <View style={styles.searchContainer}>
            <Icons.Search size={18} color="#64748b" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search booking history"
              placeholderTextColor="#94a3b8"
              style={styles.searchInput}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
          </View>
          {loading ? (
            <View style={styles.skeletonList}>
              {Array.from({ length: 6 }).map((_, index) => (
                <View key={index} style={styles.skeletonCard}>
                  <View style={styles.skeletonRowTop}>
                    <View style={[styles.skeletonLine, { width: '55%' }]}>
                      <Animated.View
                        style={[
                          styles.skeletonShimmer,
                          { transform: [{ translateX: shimmerTranslate }] },
                        ]}
                      />
                    </View>
                    <View style={[styles.skeletonLine, { width: '25%' }]}>
                      <Animated.View
                        style={[
                          styles.skeletonShimmer,
                          { transform: [{ translateX: shimmerTranslate }] },
                        ]}
                      />
                    </View>
                  </View>
                  <View style={[styles.skeletonLine, { width: '80%' }]}> 
                    <Animated.View
                      style={[
                        styles.skeletonShimmer,
                        { transform: [{ translateX: shimmerTranslate }] },
                      ]}
                    />
                  </View>
                  <View style={[styles.skeletonRow, { justifyContent: 'space-between' }]}> 
                    <View style={[styles.skeletonLine, { width: '45%' }]}>
                      <Animated.View
                        style={[
                          styles.skeletonShimmer,
                          { transform: [{ translateX: shimmerTranslate }] },
                        ]}
                      />
                    </View>
                    <View style={[styles.skeletonBadge, { width: '30%' }]}>
                      <Animated.View
                        style={[
                          styles.skeletonShimmer,
                          { transform: [{ translateX: shimmerTranslate }] },
                        ]}
                      />
                    </View>
                  </View>
                </View>
              ))}
            </View>
          ) : filteredOrders.length === 0 ? (
            <View style={{ padding: 20, alignItems: 'center' }}>
              <Text style={{ color: '#64748b' }}>
                {error
                  ? 'Unable to load transactions.'
                  : normalizedSearch
                    ? 'No matching history found.'
                    : 'You don’t have any completed or cancelled bookings yet.'}
              </Text>
              {error ? <Text style={{ color: '#ff4d4f', marginTop: 8 }}>{error}</Text> : null}
            </View>
          ) : (
            filteredOrders.map(tx => {
              const status = (tx.booking_status || '').toLowerCase();
              let statusStyle = styles.statusPending;
              let statusLabel = tx.booking_status || 'Pending';
              if (status === 'cancelled') {
                statusStyle = styles.statusCancelled;
                statusLabel = 'Cancelled';
              } else if (status === 'completed' || status === 'confirmed') {
                statusStyle = styles.statusConfirmed;
                statusLabel = status === 'completed' ? 'Completed' : 'Confirmed';
              } else if (status === 'pending') {
                statusStyle = styles.statusPending;
                statusLabel = 'Pending';
              }

              return (
                <TouchableOpacity key={tx.booking_id} style={styles.transactionCard} activeOpacity={0.8}>
                  <View style={styles.shopHeaderFull}>
                    <HighlightedText
                      text={tx.shop_name}
                      query={searchQuery}
                      style={styles.shopName}
                      numberOfLines={1}
                    />
                    <Text style={styles.date}>{formatDate(getScheduledDate(tx))}</Text>
                  </View>
                  <View style={styles.cardContent}>
                    <HighlightedText
                      text={customerFullName || 'Customer'}
                      query={searchQuery}
                      style={styles.customer}
                    />
                    <View style={styles.row}>
                      <Text style={styles.service}>
                        Service:{' '}
                        <HighlightedText
                          text={tx.service_name || '—'}
                          query={searchQuery}
                          style={styles.service}
                        />
                      </Text>
                      <Text style={styles.total}>Total: {formatAmount(tx.total_amount)}</Text>
                    </View>
                    <View style={styles.row}>
                      {status === 'cancelled' ? (
                        <HighlightedText
                          text={tx.booking_type || 'Booking'}
                          query={searchQuery}
                          style={styles.pickup}
                        />
                      ) : (
                        <Text style={styles.pickup}>
                          <HighlightedText
                            text={tx.booking_type || 'Booking'}
                            query={searchQuery}
                            style={styles.pickup}
                          />
                          {': ' + formatDate(getScheduledDate(tx))}
                        </Text>
                      )}
                      <HighlightedText
                        text={statusLabel}
                        query={searchQuery}
                        style={statusStyle}
                      />
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </View>
      </LinearGradient>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
  },
  gradientBackground: {
    flex: 1,
    minHeight: '100%',
    paddingBottom: 40,
  },
  header: {
    flexDirection: 'row',
    paddingTop: 50,
    paddingBottom: 20,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backIcon: {
    width: 24,
    height: 24,
    tintColor: '#ffffff',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: '#ffffff',
    textShadowColor: 'rgba(0, 0, 0, 0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
    letterSpacing: -0.3,
    flex: 1,
    textAlign: 'center',
    marginRight: 24, // To offset the back button and center the title
  },
  form: {
    backgroundColor: '#f6f6f6',
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.08,
    shadowRadius: 10, 
    elevation: 6,
    marginBottom: 20,
    height: '100%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  searchContainer: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dbe4ee',
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    color: '#1e293b',
    fontSize: 14,
    paddingHorizontal: 10,
    paddingVertical: 11,
  },
  searchHighlight: {
    backgroundColor: '#fef08a',
    color: '#713f12',
    fontWeight: '800',
  },
  transactionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 14,
    shadowColor: '#667eea',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 4,
    borderWidth: 1,
    borderColor: '#f1f3f8',
  },
  shopHeaderFull: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#f8f9fc',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#e8eaff',
  },
  shopName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#2d3748',
    letterSpacing: -0.2,
  },
  date: {
    fontSize: 12,
    color: '#718096',
    fontWeight: '500',
    backgroundColor: '#e8eaff',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  cardContent: {
    padding: 16,
  },
  customer: {
    fontSize: 14,
    marginBottom: 10,
    color: '#4a5568',
    fontWeight: '600',
  },
  skeletonList: {
    paddingVertical: 8,
    minHeight: 700,
  },
  skeletonCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#e9eef7',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3,
  },
  skeletonRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  skeletonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  skeletonLine: {
    height: 12,
    borderRadius: 8,
    backgroundColor: '#e8e8ef',
    marginBottom: 8,
    overflow: 'hidden',
  },
  skeletonBadge: {
    height: 12,
    borderRadius: 8,
    backgroundColor: '#e8e8ef',
    overflow: 'hidden',
  },
  skeletonShimmer: {
    position: 'absolute',
    left: -220,
    top: 0,
    bottom: 0,
    width: 220,
    backgroundColor: 'rgba(255,255,255,0.5)',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
    alignItems: 'center',
  },
  service: {
    fontSize: 13,
    color: '#2d3748',
    fontWeight: '500',
  },
  total: {
    fontSize: 14,
    fontWeight: '700',
    color: '#2d3748',
    backgroundColor: '#f0fff4',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#c6f6d5',
  },
  pickup: {
    fontSize: 12,
    color: '#718096',
    fontWeight: '500',
  },
  statusConfirmed: {
    fontSize: 12,
    color: '#218838',
    fontWeight: '600',
    backgroundColor: '#eaf7ee',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: '#b7e4c2',
  },
  statusCancelled: {
    fontSize: 12,
    color: '#b42318',
    fontWeight: '600',
    backgroundColor: '#fff1f0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: '#f5c2c0',
  },
  statusPending: {
    fontSize: 12,
    color: '#a15c00',
    fontWeight: '600',
    backgroundColor: '#fff7e6',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: '#f2d39b',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#2d3748',
    marginTop: 8,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
})