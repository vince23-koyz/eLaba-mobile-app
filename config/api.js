// implemented to avoid hard-coding URLs
import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';

// switch between different backend origins here

// const DEFAULT_BASE_ORIGIN = 'http://localhost:5000';        // iOS simulator / local
//const DEFAULT_BASE_ORIGIN = 'http://10.0.2.2:5000';         // Android emulator
const DEFAULT_BASE_ORIGIN = 'https://api.elaba.tech';      // Hostinger VPS

// Fallback origins used for recovery when primary origin is unreachable (dev only)
export const FALLBACK_ORIGINS = [ 
  'http://10.0.2.2:5000',
  'http://localhost:5000',
];

let BASE_ORIGIN = DEFAULT_BASE_ORIGIN;

export const API_CONFIG = {
  get BASE_ORIGIN() {
    return BASE_ORIGIN;
  },
  get BASE_URL() {
    return `${BASE_ORIGIN}/api`;
  },
  TIMEOUT: 15000,
};

// Shared Axios instance used across services
export const api = axios.create({
  baseURL: API_CONFIG.BASE_URL,
  timeout: API_CONFIG.TIMEOUT,
});

async function getRefreshedCustomerToken() {
  const refreshToken = await AsyncStorage.getItem('customerRefreshToken');
  if (!refreshToken) {
    await AsyncStorage.removeItem('customerAuthToken');
    throw new Error('Your login expired. Please sign in again.');
  }

  try {
    const response = await api.post(API_ENDPOINTS.AUTH.CUSTOMER_REFRESH, {
      refresh_token: refreshToken,
    });
    const token = response.data?.token;
    if (typeof token !== 'string' || !token) {
      throw new Error('The server did not return a renewed access token.');
    }
    await AsyncStorage.setItem('customerAuthToken', token);
    return token;
  } catch (error) {
    if (error?.response?.status === 401) {
      await AsyncStorage.multiRemove(['customerAuthToken', 'customerRefreshToken']);
      throw new Error('Your login expired. Please sign in again.');
    }
    throw error;
  }
}

async function withCustomerAccessToken(sendRequest) {
  let token = await AsyncStorage.getItem('customerAuthToken');
  if (!token) token = await getRefreshedCustomerToken();

  try {
    return await sendRequest(token);
  } catch (error) {
    if (error?.response?.status !== 401) throw error;
    token = await getRefreshedCustomerToken();
    try {
      return await sendRequest(token);
    } catch (retryError) {
      if (retryError?.response?.status === 401) {
        await AsyncStorage.multiRemove(['customerAuthToken', 'customerRefreshToken']);
        throw new Error('Your login expired. Please sign in again.');
      }
      throw retryError;
    }
  }
}

/**
 * @param {{
 *   booking_type: string,
 *   shop_id: number,
 *   service_id: number,
 *   pickup_address?: string,
 *   delivery_address?: string,
 *   pickup_latitude?: number | null,
 *   pickup_longitude?: number | null
 * }} request
 */
export async function createLaundryRequest(request, idempotencyKey) {
  const {
    booking_type,
    shop_id,
    service_id,
    payment_method,
    pickup_address,
    delivery_address,
    pickup_latitude,
    pickup_longitude,
  } = request;
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
    throw new Error('An idempotency key is required to submit a laundry request.');
  }
  const parsedServiceId = typeof service_id === 'number' ? service_id : Number(service_id);
  if (!Number.isSafeInteger(parsedServiceId) || parsedServiceId <= 0) {
    throw new Error('Please select a valid laundry service before submitting your request.');
  }
  if (booking_type === 'Walk in' && payment_method != null) {
    throw new Error('Choose a payment method from the booking progress screen after the shop confirms the total.');
  }

  return withCustomerAccessToken(token => api.post(
    API_ENDPOINTS.BOOKINGS.BASE,
    {
      request_mode: 'laundry_request',
      booking_type,
      shop_id,
      service_id: parsedServiceId,
      ...(booking_type === 'Pick up'
        ? {
            pickup_address,
            delivery_address,
            pickup_latitude,
            pickup_longitude,
          }
        : {}),
    },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': idempotencyKey.trim(),
      },
    },
  ));
}

export async function selectLaundryRequestPaymentMethod(bookingId, paymentMethod) {
  const parsedBookingId = typeof bookingId === 'number' ? bookingId : Number(bookingId);
  if (!Number.isSafeInteger(parsedBookingId) || parsedBookingId <= 0) {
    throw new Error('A valid booking ID is required to select a payment method.');
  }
  if (!['cash', 'online', 'qrph'].includes(paymentMethod)) {
    throw new Error('Choose Cash, Online Payment, or QR Ph.');
  }

  return withCustomerAccessToken(token => api.patch(
    API_ENDPOINTS.BOOKINGS.PAYMENT_METHOD(parsedBookingId),
    { payment_method: paymentMethod },
    { headers: { Authorization: `Bearer ${token}` } },
  ));
}

export const selectWalkInPaymentMethod = selectLaundryRequestPaymentMethod;

export async function createWalkInGCashPaymentRequest(bookingId, payload) {
  const parsedBookingId = typeof bookingId === 'number' ? bookingId : Number(bookingId);
  if (!Number.isSafeInteger(parsedBookingId) || parsedBookingId <= 0) {
    throw new Error('A valid booking ID is required to start GCash payment.');
  }
  if (!Number.isFinite(payload?.amount) || payload.amount <= 0) {
    throw new Error('A valid confirmed total amount is required to start GCash payment.');
  }

  return withCustomerAccessToken(token => api.post(
    API_ENDPOINTS.PAYMENTS.GCASH.LAUNDRY_REQUEST_CREATE(parsedBookingId),
    payload,
    { headers: { Authorization: 'Bearer ' + token } },
  ));
}

export async function verifyWalkInGCashPaymentRequest(bookingId) {
  const parsedBookingId = typeof bookingId === 'number' ? bookingId : Number(bookingId);
  if (!Number.isSafeInteger(parsedBookingId) || parsedBookingId <= 0) {
    throw new Error('A valid booking ID is required to verify GCash payment.');
  }

  return withCustomerAccessToken(token => api.post(
    API_ENDPOINTS.PAYMENTS.GCASH.LAUNDRY_REQUEST_VERIFY(parsedBookingId),
    {},
    { headers: { Authorization: 'Bearer ' + token } },
  ));
}

export async function createWalkInQrPhPaymentRequest(bookingId) {
  const parsedBookingId = typeof bookingId === 'number' ? bookingId : Number(bookingId);
  if (!Number.isSafeInteger(parsedBookingId) || parsedBookingId <= 0) {
    throw new Error('A valid booking ID is required to start QR Ph payment.');
  }
  return withCustomerAccessToken(token => api.post(
    API_ENDPOINTS.PAYMENTS.QRPH.WALK_IN_CREATE(parsedBookingId),
    {},
    { headers: { Authorization: `Bearer ${token}` } },
  ));
}

export async function verifyWalkInQrPhPaymentRequest(bookingId) {
  const parsedBookingId = typeof bookingId === 'number' ? bookingId : Number(bookingId);
  if (!Number.isSafeInteger(parsedBookingId) || parsedBookingId <= 0) {
    throw new Error('A valid booking ID is required to verify QR Ph payment.');
  }
  return withCustomerAccessToken(token => api.post(
    API_ENDPOINTS.PAYMENTS.QRPH.WALK_IN_VERIFY(parsedBookingId),
    {},
    { headers: { Authorization: `Bearer ${token}` } },
  ));
}

export const createLaundryRequestGCashPaymentRequest = createWalkInGCashPaymentRequest;
export const verifyLaundryRequestGCashPaymentRequest = verifyWalkInGCashPaymentRequest;

export async function respondToLaundryPriceConfirmation(bookingId, action) {
  const parsedBookingId = typeof bookingId === 'number' ? bookingId : Number(bookingId);
  if (!Number.isSafeInteger(parsedBookingId) || parsedBookingId <= 0) {
    throw new Error('A valid booking ID is required to respond to the final amount.');
  }
  if (action !== 'accept' && action !== 'decline') {
    throw new Error('Please choose whether to accept or decline the final amount.');
  }

  return withCustomerAccessToken(token => api.patch(
    `${API_ENDPOINTS.BOOKINGS.BASE}/${parsedBookingId}/price-confirmation-response`,
    { action },
    {
      headers: {
      Authorization: `Bearer ${token}`,
      },
    },
  ));
}

export function setBaseOrigin(origin) {
  if (typeof origin !== 'string' || !origin) return;
  BASE_ORIGIN = origin.replace(/\/$/, '');
  api.defaults.baseURL = `${BASE_ORIGIN}/api`;
}

export const API_ENDPOINTS = {
  AUTH: {
    OTP_SEND: '/otp/send',
    OTP_VERIFY: '/otp/verify',
    RESET_PASSWORD: '/otp/reset-password',
    REGISTER_CUSTOMER: '/customers',
    CUSTOMER_REFRESH: '/customers/refresh',
  },
  CUSTOMERS: {
    BASE: '/customers',
    CHANGE_PASSWORD: '/customers/change-password',
    FORGOT_PASSWORD: '/customers/forgot-password',
    VERIFY_OTP: '/customers/verify-otp',
    BY_ID: (id) => `/customers/${id}`,
    PROFILE_PICTURE: (id) => `/customers/${id}/profile-picture`,
  },
  NOTIFICATIONS: {
    LIST: '/notifications',
    UPDATE_DEVICE_TOKEN: '/notifications/update-device-token',
    DEACTIVATE_DEVICE_TOKEN: '/notifications/deactivate-device-token',
    DELETE_DEVICE_TOKEN: '/notifications/delete-device-token',
    READ_ALL: '/notifications/read-all',
    READ: (notificationId) => `/notifications/${notificationId}/read`,
    SEND: '/notifications/send-notification',
  },
  BOOKINGS: {
    BASE: '/bookings',
    PAYMENT_METHOD: (id) => `/bookings/${id}/payment-method`,
  },
  PAYMENTS: {
    BASE: '/payments',
    MODE: '/payments/mode',
    GCASH: {
      CREATE: '/payments/gcash/create',
      STATUS: (paymentIntentId) => `/payments/gcash/status/${paymentIntentId}`,
      CLEANUP: (bookingId) => `/payments/gcash/cleanup/${bookingId}`,
      WALK_IN_CREATE: (bookingId) => `/payments/gcash/walk-in/${bookingId}/create`,
      WALK_IN_VERIFY: (bookingId) => `/payments/gcash/walk-in/${bookingId}/verify`,
      LAUNDRY_REQUEST_CREATE: (bookingId) => `/payments/gcash/laundry-request/${bookingId}/create`,
      LAUNDRY_REQUEST_VERIFY: (bookingId) => `/payments/gcash/laundry-request/${bookingId}/verify`,
    },
    QRPH: {
      WALK_IN_CREATE: (bookingId) => `/payments/qrph/walk-in/${bookingId}/create`,
      WALK_IN_VERIFY: (bookingId) => `/payments/qrph/walk-in/${bookingId}/verify`,
    },
  },
  MESSAGES: {
    MARK_READ: '/messages/mark-read',
  },
  DELIVERY: {
    BASE: '/delivery',
    BY_ID: (id) => `/delivery/${id}`,
    STATUS: (id) => `/delivery/${id}/status`,
  },
  // If you later add REST endpoints for messages/chat, add them here.
};

export const SOCKET_URL = API_CONFIG.BASE_ORIGIN;

export default API_CONFIG;