//BottomTabs.tsx
import React, { useEffect, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { View, Image, Text, StyleSheet, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import HomeScreen from '../screens/HomeScreen';
import NotificationScreen from '../screens/NotificationScreen';
import ProfileScreen from '../screens/ProfileScreen';
import MessagingScreen from '../screens/Messaging/MessagingScreen';
import useNotificationCount from '../hook/useNotificationCount';
import useUnreadMessages from '../hook/useUnreadMessages';

const Tab = createBottomTabNavigator();

export default function BottomTabs() {
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768;
  const isCompactPhone = width < 360 || height < 700;
  const tabBarHeight = isTablet ? 92 : isCompactPhone ? 68 : 76;
  const tabBarBottom = 12;
  const tabBarSideInset = isTablet ? Math.min(width * 0.06, 24) : width < 360 ? 12 : Math.min(width * 0.06, 20);
  const iconSize = Math.min(34, Math.max(24, width * (isTablet ? 0.042 : 0.065)));
  const badgeSize = Math.min(20, Math.max(16, width * 0.045));
  const iconSlotSize = Math.min(38, Math.max(32, tabBarHeight * 0.5));
  const labelFontSize = Math.min(12, Math.max(10, width * (isTablet ? 0.014 : 0.028)));
  const { count, refreshCount } = useNotificationCount();
  const [customerId, setCustomerId] = useState<string | null>(null);
  const { unreadCount, refreshUnreadMessages } = useUnreadMessages(customerId || '', 'customer');

  useEffect(() => {
    const loadCustomerId = async () => {
      try {
        const id = await AsyncStorage.getItem('customerId');
        setCustomerId(id || null);
      } catch (error) {
        console.log('Error loading customer id for tabs:', error);
      }
    };

    void loadCustomerId();
  }, []);

  useFocusEffect(
    React.useCallback(() => {
      if (!customerId) return;
      void refreshUnreadMessages();
      void refreshCount();
    }, [customerId, refreshUnreadMessages, refreshCount])
  );

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarShowLabel: false,
        tabBarHideOnKeyboard: true,
        tabBarContentContainerStyle: {
          alignItems: 'center',
          justifyContent: 'center',
        },
        tabBarStyle: [
          styles.tabBarStyle,
          {
            height: tabBarHeight,
            bottom: tabBarBottom,
            left: tabBarSideInset,
            right: tabBarSideInset,
            borderRadius: isCompactPhone ? 18 : 22,
          },
        ],
        tabBarItemStyle: {
          flex: 1,
          width: '25%',
          height: tabBarHeight,
          paddingVertical: 0,
          paddingTop: '4%',
          paddingBottom: 0,
          alignItems: 'center',
          justifyContent: 'center',
        },
        tabBarIcon: ({ focused }) => {
          let iconPath;
          let label;

          if (route.name === 'HomeTab') {
            iconPath = require('../assets/img/icon/home-icon.png');
            label = 'Home';
          } else if (route.name === 'Notification') {
            iconPath = require('../assets/img/icon/bell-icon.png');
            label = 'Notifs';
          } else if (route.name === 'Messaging') {
            iconPath = require('../assets/img/icon/chat.png');
            label = 'Chats';
          } else if (route.name === 'Profile') {
            iconPath = require('../assets/img/icon/account-icon.png');
            label = 'Profile';
          }

          return (
            <View
              style={[
                styles.iconContainer,
                {
                  height: tabBarHeight,
                  justifyContent: 'center',
                  alignItems: 'center',
                },
              ]}
            >
              <View
                style={[
                  styles.iconWrapper,
                  focused && styles.activeTabContainer,
                  {
                    width: iconSlotSize,
                    height: iconSlotSize,
                    borderRadius: iconSlotSize / 2,
                  },
                ]}
              >
                <Image
                  source={iconPath}
                  style={{
                    tintColor: focused ? '#3ec6ff' : '#7a7f87',
                    width: iconSize,
                    height: iconSize,
                    resizeMode: 'contain',
                  }}
                />
              </View>
              <Text
                style={[
                  styles.iconLabel,
                  {
                    color: focused ? '#3ec6ff' : '#7a7f87',
                    fontSize: labelFontSize,
                    lineHeight: labelFontSize * 1.35,
                    marginTop: 2,
                  },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                allowFontScaling={false}
              >
                {label}
              </Text>
              {(route.name === 'Notification' && count > 0 || route.name === 'Messaging' && unreadCount > 0) && (
                <View
                  style={[
                    styles.badgeBubble,
                      {
                        width: badgeSize,
                        height: badgeSize,
                        borderRadius: badgeSize / 2,
                        top: -(badgeSize * 0.12),
                        right: -(badgeSize * 0.18),
                      },
                  ]}
                >
                  <Text style={styles.badgeText}>{route.name === 'Notification' ? (count > 99 ? '99+' : count) : (unreadCount > 99 ? '99+' : unreadCount)}</Text>
                </View>
              )}
            </View>
          );
        },
      })}
    >
      <Tab.Screen name="HomeTab" component={HomeScreen} />
      <Tab.Screen name="Messaging" component={MessagingScreen} />
      <Tab.Screen name="Notification" component={NotificationScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  tabBarStyle: {
    position: 'absolute',
    bottom: 12,
    left: 20,
    right: 20,
    height: 76,
    borderRadius: 22,
    borderTopWidth: 0,
    paddingTop: 0,
    paddingBottom: 0,
    backgroundColor: '#ffffffea',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 15,
  },
  iconContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    width: '100%',
    maxWidth: '100%',
  },
  activeTabContainer: {
    backgroundColor: '#e1f8ff',
    borderWidth: 0,
  },
  iconWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  iconLabel: {
    width: '100%',
    textAlign: 'center',
    fontWeight: '600',
  },
  badgeBubble: {
    position: 'absolute',
    backgroundColor: '#FF3B30',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  badgeText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: 'bold',
  },
});
