// hooks/useShops.ts
import { useState, useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../config/api';
import { isShopVisibleToCustomers } from '../utils/shopAvailability';
import { getApiErrorMessage } from '../utils/getApiErrorMessage';
import socketService from '../services/socketService';

interface Shop {
  shop_id: number;
  name: string;
  address?: string;
  website?: string;
  owner_name?: string;
  operation_hours?: string;
  shop_latitude?: number | string | null;
  shop_longitude?: number | string | null;
  admin_id?: number;
  logo?: string;
  status?: string; // active shops are visible to customers
  pickup_delivery_enabled?: number | boolean | string;
}

export default function useShops() {
  const [shops, setShops] = useState<Shop[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const shopStatusUpdatesRef = useRef<{ revision: number; statuses: Map<string, string> }>({
    revision: 0,
    statuses: new Map(),
  });

  const fetchShops = async () => {
    const statusRevisionAtStart = shopStatusUpdatesRef.current.revision;
    try {
      setLoading(true);
      const response = await api.get('/shop');
      const fetchedShops: Shop[] = Array.isArray(response.data) ? response.data : [];
      const statusUpdates = shopStatusUpdatesRef.current;
      const shopsWithRealtimeUpdates = statusUpdates.revision === statusRevisionAtStart
        ? fetchedShops
        : fetchedShops.map(shop => {
            const status = statusUpdates.statuses.get(String(shop.shop_id));
            return status == null ? shop : { ...shop, status };
          });
      // Include approved shops even when staff have temporarily closed them.
      const filtered = shopsWithRealtimeUpdates.filter(shop => isShopVisibleToCustomers(shop.status));
      setShops(filtered);
      setError(null);
    } catch (err: any) {
      console.log('Error fetching shops:', err.message);
      setError(getApiErrorMessage(err, 'Failed to load shops.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchShops();
  }, []);

  useEffect(() => {
    let isMounted = true;
    const handleShopStatusUpdated = (event: { shopId: string | number; status?: string }) => {
      if (event.shopId == null || event.status == null) {
        return;
      }

      const statusUpdates = shopStatusUpdatesRef.current;
      statusUpdates.revision += 1;
      statusUpdates.statuses.set(String(event.shopId), event.status);

      setShops(currentShops => {
        if (!isShopVisibleToCustomers(event.status)) {
          return currentShops.filter(shop => String(shop.shop_id) !== String(event.shopId));
        }

        return currentShops.map(shop =>
          String(shop.shop_id) === String(event.shopId)
            ? { ...shop, status: event.status }
            : shop,
        );
      });
    };

    socketService.onShopStatusUpdated(handleShopStatusUpdated);

    const connectToShopUpdates = async () => {
      try {
        const customerId = await AsyncStorage.getItem('customerId');
        if (isMounted) {
          socketService.connect(customerId || '', 'customer');
        }
      } catch (err) {
        console.error('Unable to connect to shop status updates:', err);
      }
    };

    connectToShopUpdates();

    return () => {
      isMounted = false;
      socketService.offShopStatusUpdated(handleShopStatusUpdated);
    };
  }, []);

  return { shops, loading, error, refresh: fetchShops };
}
