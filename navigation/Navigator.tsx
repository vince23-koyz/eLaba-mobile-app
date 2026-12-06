import React, { useEffect, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { View, ActivityIndicator, Text, NativeModules } from 'react-native';
import { navigationRef } from './RootNavigation';
import { flushPendingNavigation } from './RootNavigation';

import WelcomeScreen from '../screens/Auth/WelcomeScreen';
import LoginScreen from '../screens/Auth/LoginScreen';
import PasswordRecovery from '../screens/Auth/PasswordRecovery';
import SignupScreen from '../screens/Auth/SignupScreen';
import ShopDetails from '../screens/ShopScreens/ShopDetails';
import LaundryRequestReviewScreen from '../screens/ShopScreens/LaundryRequestReviewScreen';
import BookingScreen from '../screens/ShopScreens/BookingScreen';
import ConfirmationScreen from '../screens/ShopScreens/ConfirmScreen';
import BookingReceiptScreen from '../screens/ShopScreens/BookingReceiptScreen.tsx';
import MyBookingReceiptScreen from '../screens/ShopScreens/MyBookingReceiptScreen';
import PaymentMethodScreen from '../screens/ShopScreens/PaymentMethodScreen';
import BottomTabs from './BottomTabs';
import MyProfile from '../screens/MyProfile';
import TransactionHistory from '../screens/TransactionHistory';
import MessagingScreen from '../screens/Messaging/MessagingScreen';
import ConvoScreen from '../screens/Messaging/ConvoScreen';
// @ts-ignore - explicit extension for Metro/TS resolution
import WalkInBookingDetails from '../screens/WalkInBookingDetails.tsx';
import PickupBookingDetails from '../screens/PickupBookingDetails';
import DeliveryBookingDetails from '../screens/DeliveryBookingDetails';
import SettingsScreen from '../screens/SettingsScreen.tsx';
import ChangePasswordScreen from '../screens/Auth/ChangePasswordScreen';

export type RootStackParamList = {
  Welcome: undefined;
  Login: undefined;
  PasswordRecovery: undefined;
  Signup: undefined;
  Home: {
    screen?: 'Notification';
    params?: {
      notificationId?: string;
      bookingId?: number;
    };
  } | undefined;
  Messaging: undefined;
  Convo: {
    shopName: string;
    shopId: string;
    receiverId: string;
    receiverType: 'customer' | 'admin';
    avatar: any;
    useCreativeIcon?: boolean;
  };
  ShopDetails: { shop_id: number };
  LaundryRequestReview: {
    booking_type: 'Walk in' | 'Pick up';
    shop_id: number;
    shop_name: string;
    shop_logo?: string | null;
  };
  BookingService: { 
    type: 'Walk in' | 'Pick up'; 
    services: {
      service_id: number;
      offers: string;
      price: number;
      max_kg?: number | string | null;
      price_tiers?: Array<{ max_kg: number; price: number }> | string | null;
      description?: string;
    }[];
    shop_id: number;
    shop_name: string;
    // Optional pickup/delivery defaults
    pickup_address?: string;
    delivery_address?: string;
    delivery_time?: string; // ISO string
  };
  PaymentMethod: {
    booking_type: 'Walk in' | 'Pick up';
    selectedService: number;
    serviceName: string;
    servicePrice: number;
    estimatedWeightKg?: number;
    selectedDate: string;
    pickUpFee: number;
    total: number;
    shop_id: number;
    shop_name: string;
    customer_id: number;
    booking_id?: number;
    paymongoPaymentId?: string;
    paymentIntentId?: string;
    paymentRecordId?: number;
  };
  Confirmation: { 
    booking_type: 'Walk in' | 'Pick up'; 
    selectedService: number; 
    serviceName: string;
    servicePrice: number;
    estimatedWeightKg?: number;
    selectedDate: string; 
    payment: 'gcash' | 'cash' | 'cod';
    pickUpFee: number;
    total: number;
    shop_id: number;
    shop_name: string;
    customer_id: number;
    booking_id?: number;
    paymentStatus?: 'paid' | 'pending';
    paymongoPaymentId?: string;
    paymentIntentId?: string;
    paymentRecordId?: number;
    // Pickup/delivery fields
    pickup_address?: string;
    delivery_address?: string;
    delivery_time?: string; // ISO string
  };
  BookingReceipt: {
    booking_id: number;
    receiptNumber: string;
    booking_type: 'Walk in' | 'Pick up';
    serviceName: string;
    servicePrice: number;
    estimatedWeightKg?: number;
    selectedDate: string;
    payment: 'gcash' | 'cash' | 'cod';
    pickUpFee: number;
    total: number;
    shop_name: string;
    customerName: string;
    customerLastName?: string;
    paymentStatus?: 'paid' | 'pending';
    showSuccessModal?: boolean;
    pickup_address?: string;
    delivery_address?: string;
  };
  MyBookingReceipt: {
    booking_id: number;
    receiptNumber: string;
    booking_type: 'Walk in' | 'Pick up';
    serviceName: string;
    servicePrice: number;
    estimatedWeightKg?: number;
    selectedDate: string;
    payment: 'gcash' | 'cash' | 'cod' | 'online';
    pickUpFee: number;
    total: number;
    shop_name: string;
    customerName: string;
    customerLastName?: string;
    paymentStatus?: 'paid' | 'pending';
  };
  MyProfile: undefined;
  EditProfile: undefined; 
  Transaction: undefined;
  MyBookingScreen: { newRequestBookingId?: number } | undefined;
  WalkInBookingDetails: { bookingId: number };
  PickupBookingDetails: {
    bookingId: number;
    shopId?: number;
    shopAdminId?: number | string | null;
    shopName?: string;
    shopLogo?: string | null;
  };
  DeliveryBookingDetails: {
    bookingId: number;
    shopId?: number;
    shopAdminId?: number | string | null;
    shopName?: string;
    shopLogo?: string | null;
  };
  Settings: undefined;
  ChangePassword: undefined;
};
import MyBookingScreen from '../screens/MyBookingScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

const Navigator = () => {
  const [isLoading, setIsLoading] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    checkAuthStatus();
  }, []);

  const checkAuthStatus = async () => {
    try {
      const customerId = await AsyncStorage.getItem('customerId');
      const customerName = await AsyncStorage.getItem('customerName');
      const isLoggedIn = await AsyncStorage.getItem('isLoggedIn');
      
      // Check if user data exists and isLoggedIn flag is true
      if (customerId && customerName && isLoggedIn === 'true') {
        setIsLoggedIn(true);
      } else {
        setIsLoggedIn(false);
      }
    } catch (error) {
      console.log('Error checking auth status:', error);
      setIsLoggedIn(false);
    } finally {
      setIsLoading(false);
    }
  };

  // Show loading screen while checking auth status
  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#96bcff' }}>
        <ActivityIndicator size="large" color="#ffffff" />
        <Text style={{ color: '#ffffff', marginTop: 10, fontSize: 16 }}>Loading...</Text>
      </View>
    );
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => {
        flushPendingNavigation();
        NativeModules.StartupModule?.markReactReady?.();
      }}
    >
      <Stack.Navigator initialRouteName={isLoggedIn ? "Home" : "Welcome"}>
        <Stack.Screen
          name="Welcome"
          component={WelcomeScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="Login" 
          component={LoginScreen} 
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="PasswordRecovery" 
          component={PasswordRecovery} 
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="Signup" 
          component={SignupScreen} 
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="Home" 
          component={BottomTabs} 
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="Messaging" 
          component={MessagingScreen} 
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="Convo" 
          component={ConvoScreen} 
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="ShopDetails"  
          component={ShopDetails} 
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="LaundryRequestReview"
          component={LaundryRequestReviewScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="BookingService"  
          component={BookingScreen} 
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="PaymentMethod"
          component={PaymentMethodScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="Confirmation" 
          component={ConfirmationScreen}
          options={({ route }) => ({
            headerShown: false,
            gestureEnabled: !(route.params.payment === 'gcash' && route.params.paymentStatus === 'paid'),
            headerBackButtonMenuEnabled: false,
          })}
        />
        <Stack.Screen 
          name="BookingReceipt" 
          component={BookingReceiptScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="MyBookingReceipt" 
          component={MyBookingReceiptScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen 
          name="MyProfile" 
          component={MyProfile} 
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Transaction"
          component={TransactionHistory}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="MyBookingScreen"
          component={MyBookingScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="WalkInBookingDetails"
          component={WalkInBookingDetails}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="PickupBookingDetails"
          component={PickupBookingDetails}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="DeliveryBookingDetails"
          component={DeliveryBookingDetails}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="ChangePassword"
          component={ChangePasswordScreen}
          options={{ headerShown: false }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
};

export default Navigator;
