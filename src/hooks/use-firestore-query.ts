import { useQuery, useMutation, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import {
  collection,
  query,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  Timestamp,
  QueryConstraint,
  FirestoreError,
  onSnapshot,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { useEffect, useState } from "react";

type SharedSnapshot = QuerySnapshot<DocumentData>;
type SharedSubscriber = (snapshot: SharedSnapshot | null, error?: string) => void;
const sharedCollections = new Map<string, {
  uid: string;
  subscribers: Set<SharedSubscriber>;
  unsubscribe: () => void;
  snapshot: SharedSnapshot | null;
  timer: ReturnType<typeof setTimeout> | null;
}>();

if (auth && typeof window !== "undefined") {
  onAuthStateChanged(auth, user => {
    for (const [key, listener] of sharedCollections) {
      if (listener.uid === user?.uid) continue;
      if (listener.timer) clearTimeout(listener.timer);
      listener.unsubscribe();
      sharedCollections.delete(key);
    }
  });
}

function subscribeToCollection(uid: string, collectionName: string, subscriber: SharedSubscriber) {
  const key = `${uid}/${collectionName}`;
  let listener = sharedCollections.get(key);
  if (!listener) {
    const subscribers = new Set<SharedSubscriber>();
    const next = {
      uid,
      subscribers,
      snapshot: null as SharedSnapshot | null,
      timer: null as ReturnType<typeof setTimeout> | null,
      unsubscribe: () => {},
    };
    sharedCollections.set(key, next);
    next.unsubscribe = onSnapshot(collection(db, collectionName),
      { includeMetadataChanges: true },
      snapshot => {
        next.snapshot = snapshot;
        for (const notify of next.subscribers) notify(snapshot);
      },
      error => {
        sharedCollections.delete(key);
        for (const notify of next.subscribers) notify(null, error.message);
      },
    );
    listener = next;
  }
  if (listener.timer) clearTimeout(listener.timer);
  listener.timer = null;
  listener.subscribers.add(subscriber);
  if (listener.snapshot) subscriber(listener.snapshot);
  return () => {
    listener.subscribers.delete(subscriber);
    if (listener.subscribers.size > 0) return;
    // Keep the live target briefly between route changes so opening the next
    // ledger page does not read the entire production collection again.
    listener.timer = setTimeout(() => {
      listener.unsubscribe();
      if (sharedCollections.get(key) === listener) sharedCollections.delete(key);
    }, 2 * 60 * 1000);
  };
}

async function fetchCollection<T>(
  collectionName: string,
  constraints: QueryConstraint[] = []
): Promise<T[]> {
  if (!db) throw new Error("Firestore not initialized");
  const q = query(collection(db, collectionName), ...constraints);
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
}

export function useCollectionQuery<T>(
  collectionName: string,
  constraints: QueryConstraint[] = [],
  options?: Partial<UseQueryOptions<T[]>>
) {
  return useQuery<T[]>({
    queryKey: [collectionName, JSON.stringify(constraints)],
    queryFn: () => fetchCollection<T>(collectionName, constraints),
    staleTime: 5 * 60 * 1000,
    ...options,
  });
}

export function useCollectionQueryByIds<T>(
  collectionName: string,
  ids: string[],
  options?: Partial<UseQueryOptions<(T & { id: string })[]>>
) {
  return useQuery<(T & { id: string })[]>({
    queryKey: [collectionName, "ids", ...ids],
    queryFn: async () => {
      if (!db) throw new Error("Firestore not initialized");
      if (ids.length === 0) return [];
      const results: (T & { id: string })[] = [];
      const snapshots = await Promise.all(ids.map(id => getDoc(doc(db, collectionName, id))));
      for (const snap of snapshots) {
        if (snap.exists()) results.push({ id: snap.id, ...snap.data() } as T & { id: string });
      }
      return results;
    },
    enabled: ids.length > 0,
    staleTime: 5 * 60 * 1000,
    ...options,
  });
}

export function useRealtimeCollection<T>(
  collectionName: string,
  constraints: QueryConstraint[] = [],
  includeMetadataChanges = false,
  enabled = true
) {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState(!!db);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(true);
  const [hasPendingWrites, setHasPendingWrites] = useState(false);

  const constraintsKey = JSON.stringify(constraints);
  const userUid = auth?.currentUser?.uid;

  useEffect(() => {
    if (!db || !enabled) return;
    if (constraints.length === 0 && userUid) {
      return subscribeToCollection(userUid, collectionName, (snapshot, failure) => {
        if (failure) {
          setError(failure);
          setLoading(false);
          return;
        }
        if (!snapshot) return;
        setData(snapshot.docs.map(d => ({ id: d.id, ...d.data() }) as T));
        setFromCache(snapshot.metadata.fromCache);
        setHasPendingWrites(snapshot.metadata.hasPendingWrites);
        setError(null);
        setLoading(false);
      });
    }
    const q = query(collection(db, collectionName), ...constraints);
    const unsubscribe = onSnapshot(
      q,
      { includeMetadataChanges },
      (snap) => {
        setData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T));
        setFromCache(snap.metadata.fromCache);
        setHasPendingWrites(snap.metadata.hasPendingWrites);
        setError(null);
        setLoading(false);
      },
      (err: FirestoreError) => {
        setError(err.message);
        setFromCache(true);
        setLoading(false);
      }
    );
    return unsubscribe;
    // The serialized constraints identify a query across renders. Firestore's
    // constraint objects are recreated by inline page calls on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionName, constraintsKey, includeMetadataChanges, enabled, userUid]);

  return { data, loading, error, fromCache, hasPendingWrites };
}

export function useFirestoreMutation(collectionName: string) {
  const queryClient = useQueryClient();

  const add = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      if (!db) throw new Error("Firestore not initialized");
      return addDoc(collection(db, collectionName), {
        ...data,
        createdAt: Timestamp.now(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [collectionName] });
    },
  });

  const update = useMutation({
    mutationFn: async ({ docId, data }: { docId: string; data: Record<string, unknown> }) => {
      if (!db) throw new Error("Firestore not initialized");
      return updateDoc(doc(db, collectionName, docId), {
        ...data,
        updatedAt: Timestamp.now(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [collectionName] });
    },
  });

  const remove = useMutation({
    mutationFn: async (docId: string) => {
      if (!db) throw new Error("Firestore not initialized");
      return deleteDoc(doc(db, collectionName, docId));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [collectionName] });
    },
  });

  return { add, update, remove };
}
