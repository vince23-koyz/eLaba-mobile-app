import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import socketService from '../services/socketService';
import { countUnreadNotifications, fetchNotifications, NotificationItem } from '../services/notificationService';
import notifBus from '../services/notificationBus';

export default function useNotificationCount() {
  const [count, setCount] = useState(0);
  const customerIdRef = useRef<string | null>(null);

  const refreshCount = useCallback(async () => {
    const id = customerIdRef.current || await AsyncStorage.getItem('customerId');
    customerIdRef.current = id;
    if (!id) {
      setCount(0);
      return;
    }

    try {
      const list = await fetchNotifications(id, 'customer');
      setCount(countUnreadNotifications(list));
    } catch (e) {
      console.log('[NotifCount] Failed to fetch', e);
    }
  }, []);

  useEffect(() => {
    void refreshCount();

    const onNew = (_notif: NotificationItem) => {
      void refreshCount();
    };
    socketService.onNewNotification(onNew);

    const offAll = notifBus.on('notifications:allRead', () => setCount(0));
    const offOne = notifBus.on('notifications:readOne', () => {
      void refreshCount();
    });
    return () => {
      socketService.offNewNotification();
      offAll();
      offOne();
    };
  }, [refreshCount]);

  const clearCount = () => setCount(0);
  const decrement = (n = 1) => setCount((c) => Math.max(0, c - n));

  return { count, clearCount, decrement, refreshCount };
}
