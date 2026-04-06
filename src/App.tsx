import React, { Component, useState, useEffect, ReactNode } from 'react';
import { 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged, 
  User,
  GoogleAuthProvider
} from 'firebase/auth';
import { 
  collection, 
  query, 
  where,
  onSnapshot, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc, 
  serverTimestamp,
  Timestamp,
  getDocs,
  getDoc,
  setDoc,
  orderBy,
  getDocFromServer
} from 'firebase/firestore';
import { auth, db, googleProvider } from './firebase';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { format } from 'date-fns';
import { CheckCircle2, Circle, Trash2, Sparkles, LogOut, Loader2, RefreshCw, Link, Plus, List as ListIcon, Users, MessageSquare, Send, UserPlus, Copy, ChevronLeft } from 'lucide-react';

// Initialize Gemini
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

interface TaskList {
  id: string;
  title: string;
  userId: string;
  googleTaskListId?: string;
  createdAt: Timestamp;
}

interface Task {
  id: string;
  title: string;
  completed: boolean;
  createdAt: Timestamp;
  userId: string;
  listId: string;
  googleTaskId?: string;
}

interface UserProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  friendId: string;
  createdAt: Timestamp;
}

interface Friend {
  uid: string;
  displayName: string;
  photoURL: string;
  addedAt: Timestamp;
}

interface Message {
  id: string;
  senderId: string;
  text: string;
  createdAt: Timestamp;
}

// --- Error Handling ---
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
  }
}

function handleFirestoreError(error: any, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo, null, 2));
  throw new Error(JSON.stringify(errInfo));
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorInfo: string | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState;
  public props: ErrorBoundaryProps;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorInfo: null };
    this.props = props;
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, errorInfo: error.message || String(error) };
  }

  render() {
    if (this.state.hasError) {
      let displayMessage = "Something went wrong.";
      try {
        const parsed = JSON.parse(this.state.errorInfo || '');
        if (parsed.error?.includes('insufficient permissions')) {
          displayMessage = `Security Rules Error: ${parsed.operationType} at ${parsed.path}. Please check your Firestore rules.`;
        } else {
          displayMessage = parsed.error || displayMessage;
        }
      } catch (e) {
        displayMessage = this.state.errorInfo || displayMessage;
      }

      return (
        <div className="min-h-screen bg-red-50 flex flex-col items-center justify-center p-6 text-center">
          <div className="bg-white p-8 rounded-2xl shadow-xl max-w-md border border-red-100">
            <h2 className="text-2xl font-bold text-red-600 mb-4">Application Error</h2>
            <p className="text-gray-600 mb-6">{displayMessage}</p>
            <button 
              onClick={() => window.location.reload()}
              className="bg-red-600 text-white px-6 py-2 rounded-lg font-medium hover:bg-red-700 transition-colors"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  
  const [currentView, setCurrentView] = useState<'tasks' | 'chat'>('tasks');
  
  const [taskLists, setTaskLists] = useState<TaskList[]>([]);
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [newListTitle, setNewListTitle] = useState('');
  
  const [tasks, setTasks] = useState<Task[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  
  const [friends, setFriends] = useState<Friend[]>([]);
  const [newFriendId, setNewFriendId] = useState('');
  const [activeChatFriend, setActiveChatFriend] = useState<Friend | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessageText, setNewMessageText] = useState('');
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');

  const [isGenerating, setIsGenerating] = useState(false);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Auth Listener & Profile Setup
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        const userRef = doc(db, 'users', currentUser.uid);
        try {
          const userSnap = await getDoc(userRef);
          
          if (!userSnap.exists()) {
            const newFriendId = Math.random().toString(36).substring(2, 8).toUpperCase();
            const newProfile = {
              uid: currentUser.uid,
              displayName: currentUser.displayName || 'User',
              photoURL: currentUser.photoURL || '',
              friendId: newFriendId,
              createdAt: serverTimestamp()
            };
            await setDoc(userRef, newProfile);
            setUserProfile({ ...newProfile, createdAt: Timestamp.now() } as UserProfile);
          } else {
            setUserProfile(userSnap.data() as UserProfile);
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `users/${currentUser.uid}`);
        }
      } else {
        setUserProfile(null);
      }
      setIsAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Validate Connection to Firestore
  useEffect(() => {
    if (user) {
      const testConnection = async () => {
        try {
          await getDocFromServer(doc(db, 'test', 'connection'));
        } catch (error: any) {
          if (error.message?.includes('the client is offline')) {
            console.error("Please check your Firebase configuration. The client is offline.");
          }
        }
      };
      testConnection();
    }
  }, [user]);

  // Fetch Friends
  useEffect(() => {
    if (!isAuthReady || !user) {
      setFriends([]);
      return;
    }

    const friendsRef = collection(db, 'users', user.uid, 'friends');
    const unsubscribe = onSnapshot(friendsRef, (snapshot) => {
      const friendsData = snapshot.docs.map(doc => ({
        ...doc.data()
      })) as Friend[];
      setFriends(friendsData);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, `users/${user.uid}/friends`);
    });

    return () => unsubscribe();
  }, [user, isAuthReady]);

  // Fetch Chat Messages
  useEffect(() => {
    if (!user || !activeChatFriend) {
      setMessages([]);
      return;
    }

    const chatId = [user.uid, activeChatFriend.uid].sort().join('_');
    const chatRef = doc(db, 'chats', chatId);
    const messagesRef = collection(db, 'chats', chatId, 'messages');
    const q = query(messagesRef, orderBy('createdAt', 'asc'));

    let unsubMessages: () => void = () => {};

    // First, listen to the chat document itself to know when it exists
    const unsubChat = onSnapshot(chatRef, (chatSnap) => {
      if (chatSnap.exists()) {
        // Chat exists, now listen to messages
        if (unsubMessages) unsubMessages(); // Clean up previous listener if any
        unsubMessages = onSnapshot(q, (snapshot) => {
          const msgs = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
          })) as Message[];
          setMessages(msgs);
        }, (error) => {
          handleFirestoreError(error, OperationType.LIST, `chats/${chatId}/messages`);
        });
      } else {
        setMessages([]);
      }
    }, (error) => {
      // If we can't even check the chat doc, it might be a new chat or permission issue
      // We don't throw here to avoid crashing the UI for new chats
      console.warn("Chat doc listener error (expected for new chats):", error);
      setMessages([]);
    });

    return () => {
      unsubChat();
      if (unsubMessages) unsubMessages();
    };
  }, [user, activeChatFriend]);

  // Fetch Task Lists
  useEffect(() => {
    if (!isAuthReady || !user) {
      setTaskLists([]);
      setActiveListId(null);
      return;
    }

    const listsRef = collection(db, 'users', user.uid, 'taskLists');
    const unsubscribe = onSnapshot(listsRef, (snapshot) => {
      const listsData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as TaskList[];
      
      listsData.sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0));
      
      if (listsData.length === 0) {
        // Create default list if none exists
        addDoc(listsRef, {
          title: 'My Tasks',
          userId: user.uid,
          createdAt: serverTimestamp()
        });
      } else {
        setTaskLists(listsData);
        if (!activeListId || !listsData.find(l => l.id === activeListId)) {
          setActiveListId(listsData[0].id);
        }
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, `users/${user.uid}/taskLists`);
    });

    return () => unsubscribe();
  }, [user, isAuthReady]);

  // Fetch Tasks for Active List
  useEffect(() => {
    if (!user || !activeListId) {
      setTasks([]);
      return;
    }

    const tasksRef = collection(db, 'users', user.uid, 'tasks');
    const q = query(tasksRef, where('listId', '==', activeListId));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const tasksData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Task[];
      
      // Sort client-side to avoid needing a composite index immediately
      tasksData.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
      setTasks(tasksData);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, `users/${user.uid}/tasks`);
    });

    return () => unsubscribe();
  }, [user, activeListId]);

  const handleLogin = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setGoogleToken(credential.accessToken);
      }
    } catch (error) {
      console.error("Login failed:", error);
    }
  };

  const [isSending, setIsSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setGoogleToken(null);
      setCurrentView('tasks');
      setActiveChatFriend(null);
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  // --- Friend & Chat Actions ---
  const handleAddFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFriendId.trim() || !user || !userProfile) return;

    const friendIdUpper = newFriendId.trim().toUpperCase();
    try {
      const q = query(collection(db, 'users'), where('friendId', '==', friendIdUpper));
      const snap = await getDocs(q);
      
      if (snap.empty) {
        alert('User not found with that ID.');
        return;
      }

      const friendDoc = snap.docs[0];
      const friendData = friendDoc.data() as UserProfile;

      if (friendData.uid === user.uid) {
        alert('You cannot add yourself as a friend.');
        return;
      }

      // Add to my friends
      const myFriendPath = `users/${user.uid}/friends/${friendData.uid}`;
      try {
        await setDoc(doc(db, myFriendPath), {
          uid: friendData.uid,
          displayName: friendData.displayName,
          photoURL: friendData.photoURL,
          addedAt: serverTimestamp()
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, myFriendPath);
      }

      // Add me to their friends (mutual)
      const theirFriendPath = `users/${friendData.uid}/friends/${user.uid}`;
      try {
        await setDoc(doc(db, theirFriendPath), {
          uid: user.uid,
          displayName: userProfile.displayName,
          photoURL: userProfile.photoURL,
          addedAt: serverTimestamp()
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, theirFriendPath);
      }

      setNewFriendId('');
      alert(`Added ${friendData.displayName} as a friend!`);
    } catch (error: any) {
      if (error.message?.includes('Firestore Error')) throw error;
      console.error("Error adding friend:", error);
      alert('Failed to add friend.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessageText.trim() || !user || !activeChatFriend) return;

    const chatId = [user.uid, activeChatFriend.uid].sort().join('_');
    const chatRef = doc(db, 'chats', chatId);
    
    try {
      setIsSending(true);
      setActionError(null);
      // Ensure chat document exists
      try {
        const chatSnap = await getDoc(chatRef);
        if (!chatSnap.exists()) {
          await setDoc(chatRef, {
            participants: [user.uid, activeChatFriend.uid],
            createdAt: serverTimestamp()
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `chats/${chatId}`);
      }

      // Add message
      const messagesPath = `chats/${chatId}/messages`;
      try {
        await addDoc(collection(db, messagesPath), {
          senderId: user.uid,
          text: newMessageText.trim(),
          createdAt: serverTimestamp()
        });
        setNewMessageText('');
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, messagesPath);
      }
    } catch (error: any) {
      console.error("Error sending message:", error);
      let msg = "Failed to send message.";
      if (error.message) {
        try {
          const parsed = JSON.parse(error.message);
          if (parsed.error?.includes('insufficient permissions')) {
            msg = "Permission denied. Please check chat rules.";
          }
        } catch (e) {}
      }
      setActionError(msg);
    } finally {
      setIsSending(false);
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editDisplayName.trim()) return;

    try {
      const userRef = doc(db, 'users', user.uid);
      await updateDoc(userRef, {
        displayName: editDisplayName.trim()
      });
      setUserProfile(prev => prev ? { ...prev, displayName: editDisplayName.trim() } : null);
      setIsEditingProfile(false);
      alert('Profile updated!');
    } catch (error) {
      console.error("Error updating profile:", error);
      alert('Failed to update profile.');
    }
  };

  // --- Google Tasks API Helpers ---
  const activeGoogleListId = taskLists.find(l => l.id === activeListId)?.googleTaskListId || '@default';

  const createGoogleTask = async (title: string, token: string, listId: string) => {
    const res = await fetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    });
    if (!res.ok) throw new Error('Failed to create Google Task');
    const data = await res.json();
    return data.id;
  };

  const updateGoogleTask = async (taskId: string, completed: boolean, token: string, listId: string) => {
    const res = await fetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks/${taskId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: completed ? 'completed' : 'needsAction' })
    });
    if (!res.ok) throw new Error('Failed to update Google Task');
  };

  const deleteGoogleTask = async (taskId: string, token: string, listId: string) => {
    const res = await fetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks/${taskId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok && res.status !== 404) throw new Error('Failed to delete Google Task');
  };

  const syncWithGoogle = async () => {
    if (!googleToken || !user) return;
    setIsSyncing(true);
    try {
      // 1. Get Default List from Google
      const defaultListRes = await fetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists/@default', {
        headers: { Authorization: `Bearer ${googleToken}` }
      });
      let defaultGList = null;
      if (defaultListRes.ok) {
        defaultGList = await defaultListRes.json();
      }

      // 2. Get All Lists from Google
      const listsRes = await fetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists', {
        headers: { Authorization: `Bearer ${googleToken}` }
      });
      if (!listsRes.ok) throw new Error('Failed to fetch Google Task Lists');
      const listsData = await listsRes.json();
      const gLists = listsData.items || [];

      const listsRef = collection(db, 'users', user.uid, 'taskLists');
      const currentLists = [...taskLists];

      // 3. Map default list if we have an unlinked local list
      if (defaultGList) {
        const unlinkedLocal = currentLists.find(l => !l.googleTaskListId);
        const defaultAlreadyLinked = currentLists.some(l => l.googleTaskListId === defaultGList.id);
        
        if (unlinkedLocal && !defaultAlreadyLinked) {
          await updateDoc(doc(db, 'users', user.uid, 'taskLists', unlinkedLocal.id), {
            googleTaskListId: defaultGList.id,
            title: defaultGList.title
          });
          unlinkedLocal.googleTaskListId = defaultGList.id;
          unlinkedLocal.title = defaultGList.title;
        }
      }

      // 4. Pull lists from Google
      for (const gList of gLists) {
        const existing = currentLists.find(l => l.googleTaskListId === gList.id);
        if (!existing) {
          const docRef = await addDoc(listsRef, {
            title: gList.title,
            userId: user.uid,
            googleTaskListId: gList.id,
            createdAt: serverTimestamp()
          });
          currentLists.push({ id: docRef.id, title: gList.title, userId: user.uid, googleTaskListId: gList.id, createdAt: Timestamp.now() });
        } else if (existing.title !== gList.title) {
          await updateDoc(doc(db, 'users', user.uid, 'taskLists', existing.id), {
            title: gList.title
          });
          existing.title = gList.title;
        }
      }

      // 5. Push local lists to Google
      for (const lList of currentLists) {
        if (!lList.googleTaskListId) {
          const createRes = await fetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists', {
            method: 'POST',
            headers: { Authorization: `Bearer ${googleToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: lList.title })
          });
          if (createRes.ok) {
            const newGList = await createRes.json();
            await updateDoc(doc(db, 'users', user.uid, 'taskLists', lList.id), {
              googleTaskListId: newGList.id
            });
            lList.googleTaskListId = newGList.id;
          }
        }
      }

      // 6. Sync Tasks for ALL linked lists
      for (const list of currentLists) {
        if (!list.googleTaskListId) continue;

        const tasksRes = await fetch(`https://tasks.googleapis.com/tasks/v1/lists/${list.googleTaskListId}/tasks?showHidden=true`, {
          headers: { Authorization: `Bearer ${googleToken}` }
        });
        
        if (tasksRes.ok) {
          const tasksData = await tasksRes.json();
          const gTasks = tasksData.items || [];
          
          const localTasksQuery = query(collection(db, 'users', user.uid, 'tasks'), where('listId', '==', list.id));
          const localTasksSnapshot = await getDocs(localTasksQuery);
          const localTasks = localTasksSnapshot.docs.map(d => ({ id: d.id, ...d.data() } as Task));
          
          const gTaskIds = new Set(gTasks.map((t: any) => t.id));

          // Pull tasks from Google
          for (const gTask of gTasks) {
            const existing = localTasks.find(t => t.googleTaskId === gTask.id);
            const isCompleted = gTask.status === 'completed';
            
            if (existing) {
              if (existing.title !== gTask.title || existing.completed !== isCompleted) {
                await updateDoc(doc(db, 'users', user.uid, 'tasks', existing.id), {
                  title: gTask.title,
                  completed: isCompleted
                });
              }
            } else {
              if (gTask.title?.trim()) {
                await addDoc(collection(db, 'users', user.uid, 'tasks'), {
                  title: gTask.title,
                  completed: isCompleted,
                  userId: user.uid,
                  listId: list.id,
                  googleTaskId: gTask.id,
                  createdAt: serverTimestamp()
                });
              }
            }
          }

          // Push local tasks to Google or delete if removed remotely
          for (const lTask of localTasks) {
            if (lTask.googleTaskId && !gTaskIds.has(lTask.googleTaskId)) {
              await deleteDoc(doc(db, 'users', user.uid, 'tasks', lTask.id));
            } else if (!lTask.googleTaskId) {
              const createRes = await fetch(`https://tasks.googleapis.com/tasks/v1/lists/${list.googleTaskListId}/tasks`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${googleToken}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: lTask.title, status: lTask.completed ? 'completed' : 'needsAction' })
              });
              if (createRes.ok) {
                const newGTask = await createRes.json();
                await updateDoc(doc(db, 'users', user.uid, 'tasks', lTask.id), {
                  googleTaskId: newGTask.id
                });
              }
            }
          }
        }
      }
    } catch (error) {
      console.error("Sync failed:", error);
    } finally {
      setIsSyncing(false);
    }
  };

  // --- Local Actions ---
  const addList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListTitle.trim() || !user) return;
    try {
      let gListId = null;
      if (googleToken) {
        const res = await fetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists', {
          method: 'POST',
          headers: { Authorization: `Bearer ${googleToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: newListTitle.trim() })
        });
        if (res.ok) {
          const data = await res.json();
          gListId = data.id;
        }
      }

      const listData: any = {
        title: newListTitle.trim(),
        userId: user.uid,
        createdAt: serverTimestamp()
      };
      if (gListId) listData.googleTaskListId = gListId;

      const docRef = await addDoc(collection(db, 'users', user.uid, 'taskLists'), listData);
      setActiveListId(docRef.id);
      setNewListTitle('');
    } catch (error) {
      console.error("Error adding list:", error);
    }
  };

  const addTask = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newTaskTitle.trim() || !user || !activeListId) return;

    try {
      let gTaskId = null;
      const activeList = taskLists.find(l => l.id === activeListId);
      const activeGoogleListId = activeList?.googleTaskListId;

      if (googleToken && activeGoogleListId) {
        try {
          gTaskId = await createGoogleTask(newTaskTitle.trim(), googleToken, activeGoogleListId);
        } catch (e) {
          console.error("Failed to sync to Google Tasks:", e);
        }
      }

      const tasksRef = collection(db, 'users', user.uid, 'tasks');
      const taskData: any = {
        title: newTaskTitle.trim(),
        completed: false,
        createdAt: serverTimestamp(),
        userId: user.uid,
        listId: activeListId
      };
      if (gTaskId) taskData.googleTaskId = gTaskId;
      
      await addDoc(tasksRef, taskData);
      setNewTaskTitle('');
    } catch (error) {
      console.error("Error adding task:", error);
    }
  };

  const toggleTask = async (task: Task) => {
    if (!user) return;
    try {
      const taskList = taskLists.find(l => l.id === task.listId);
      const gListId = taskList?.googleTaskListId;

      if (googleToken && task.googleTaskId && gListId) {
        try {
          await updateGoogleTask(task.googleTaskId, !task.completed, googleToken, gListId);
        } catch (e) {
          console.error("Failed to update Google Task:", e);
        }
      }

      const taskRef = doc(db, 'users', user.uid, 'tasks', task.id);
      await updateDoc(taskRef, {
        completed: !task.completed
      });
    } catch (error) {
      console.error("Error toggling task:", error);
    }
  };

  const deleteTask = async (task: Task) => {
    if (!user) return;
    try {
      const taskList = taskLists.find(l => l.id === task.listId);
      const gListId = taskList?.googleTaskListId;

      if (googleToken && task.googleTaskId && gListId) {
        try {
          await deleteGoogleTask(task.googleTaskId, googleToken, gListId);
        } catch (e) {
          console.error("Failed to delete Google Task:", e);
        }
      }

      const taskRef = doc(db, 'users', user.uid, 'tasks', task.id);
      await deleteDoc(taskRef);
    } catch (error) {
      console.error("Error deleting task:", error);
    }
  };

  const suggestTasksWithAI = async () => {
    if (!user || !activeListId) return;
    setIsGenerating(true);
    try {
      const currentTaskTitles = tasks.map(t => t.title).join(', ');
      const activeListTitle = taskLists.find(l => l.id === activeListId)?.title || '';
      
      const prompt = `
        The user is managing a task list named "${activeListTitle}".
        Based on their current tasks: [${currentTaskTitles}], 
        suggest 3 new, actionable tasks they might need to do next for this specific list.
        Return ONLY the 3 tasks as a plain text list separated by newlines, with no bullet points or extra conversational text.
        If the user has no tasks, suggest 3 relevant tasks based on the list name "${activeListTitle}".
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH }
        }
      });

      const suggestions = response.text?.split('\n').filter(t => t.trim().length > 0) || [];
      
      const tasksRef = collection(db, 'users', user.uid, 'tasks');
      const activeList = taskLists.find(l => l.id === activeListId);
      const activeGoogleListId = activeList?.googleTaskListId;

      for (const suggestion of suggestions.slice(0, 3)) {
        let gTaskId = null;
        if (googleToken && activeGoogleListId) {
          try {
            gTaskId = await createGoogleTask(suggestion.trim(), googleToken, activeGoogleListId);
          } catch (e) {
            console.error("Failed to sync AI task to Google Tasks:", e);
          }
        }
        
        const taskData: any = {
          title: suggestion.trim(),
          completed: false,
          createdAt: serverTimestamp(),
          userId: user.uid,
          listId: activeListId
        };
        if (gTaskId) taskData.googleTaskId = gTaskId;
        
        await addDoc(tasksRef, taskData);
      }
    } catch (error) {
      console.error("AI Suggestion failed:", error);
    } finally {
      setIsGenerating(false);
    }
  };

  if (!isAuthReady) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-gray-50 text-gray-800 font-sans flex flex-col">
        {/* Header */}
        <header className="bg-white border-b border-gray-200 px-6 py-4 flex justify-between items-center sticky top-0 z-10">
          <h1 className="text-xl font-semibold tracking-tight text-gray-900 flex items-center gap-2">
            <CheckCircle2 className="w-6 h-6 text-blue-600" />
            TaskFlow
          </h1>
          {user ? (
            <div className="flex items-center gap-6">
              <nav className="flex items-center bg-gray-100 rounded-lg p-1">
                <button
                  onClick={() => setCurrentView('tasks')}
                  className={`flex items-center gap-2 px-3 md:px-4 py-1.5 rounded-md text-sm font-medium transition-all ${
                    currentView === 'tasks' 
                      ? 'bg-white text-blue-600 shadow-sm' 
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <ListIcon className="w-4 h-4" />
                  <span className="hidden sm:inline">Tasks</span>
                </button>
                <button
                  onClick={() => setCurrentView('chat')}
                  className={`flex items-center gap-2 px-3 md:px-4 py-1.5 rounded-md text-sm font-medium transition-all ${
                    currentView === 'chat' 
                      ? 'bg-white text-blue-600 shadow-sm' 
                      : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span className="hidden sm:inline">Chat</span>
                </button>
              </nav>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <img 
                    src={user.photoURL || `https://ui-avatars.com/api/?name=${user.email}`} 
                    alt="Profile" 
                    className="w-8 h-8 rounded-full bg-gray-200"
                    referrerPolicy="no-referrer"
                  />
                  <div className="hidden sm:flex flex-col">
                    <span className="text-sm font-medium leading-none">{user.displayName || user.email}</span>
                    {userProfile && (
                      <span className="text-[10px] text-gray-400 font-mono mt-1">ID: {userProfile.friendId}</span>
                    )}
                  </div>
                </div>
                <button 
                  onClick={handleLogout}
                  className="p-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-md transition-colors"
                  title="Logout"
                >
                  <LogOut className="w-5 h-5" />
                </button>
              </div>
            </div>
          ) : null}
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto p-4 md:p-6 overflow-hidden">
          {!user ? (
            <div className="mt-20 flex flex-col items-center text-center max-w-md mx-auto">
              <div className="w-20 h-20 bg-blue-100 text-blue-600 rounded-2xl flex items-center justify-center mb-6">
                <CheckCircle2 className="w-10 h-10" />
              </div>
              <h2 className="text-3xl font-bold text-gray-900 mb-4 tracking-tight">Manage your tasks simply.</h2>
              <p className="text-gray-500 mb-8">
                A minimalist, flat-design task manager powered by Firebase and Gemini AI. 
                Sign in to organize your day and sync with Google Tasks.
              </p>
              <button 
                onClick={handleLogin}
                className="flex items-center gap-3 bg-white border border-gray-300 text-gray-700 px-6 py-3 rounded-lg font-medium hover:bg-gray-50 transition-colors shadow-sm"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                </svg>
                Sign in with Google
              </button>
            </div>
          ) : currentView === 'tasks' ? (
            <div className="flex flex-col md:flex-row gap-6 h-full">
              {/* Sidebar: Task Lists */}
              <div className="w-full md:w-64 flex-shrink-0 flex flex-col gap-4">
                {/* Navigation Toggle (Mobile & Sidebar) */}
                <div className="bg-white border border-gray-200 rounded-xl p-2 flex gap-2 shadow-sm">
                  <button
                    onClick={() => setCurrentView('tasks')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${
                      currentView === 'tasks' ? 'bg-blue-50 text-blue-700' : 'text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    <ListIcon className="w-4 h-4" />
                    Tasks
                  </button>
                  <button
                    onClick={() => setCurrentView('chat')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${
                      currentView === 'chat' ? 'bg-blue-50 text-blue-700' : 'text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    <Users className="w-4 h-4" />
                    Chat
                  </button>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 px-2 flex items-center gap-2">
                    <ListIcon className="w-4 h-4" />
                    My Lists
                  </h3>
                  <ul className="space-y-1">
                    {taskLists.map(list => (
                      <li key={list.id}>
                        <button
                          onClick={() => setActiveListId(list.id)}
                          className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                            activeListId === list.id 
                              ? 'bg-blue-50 text-blue-700' 
                              : 'text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          {list.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <form onSubmit={addList} className="mt-4 flex gap-2 px-1">
                    <input 
                      type="text" 
                      value={newListTitle}
                      onChange={e => setNewListTitle(e.target.value)}
                      placeholder="New list..."
                      className="flex-1 bg-gray-50 border border-gray-200 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button 
                      type="submit" 
                      disabled={!newListTitle.trim()} 
                      className="p-1.5 bg-blue-600 text-white rounded-md disabled:opacity-50 hover:bg-blue-700 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              </div>

              {/* Main Content: Tasks */}
              <div className="flex-1 min-w-0">
                {/* Google Tasks Connection Banner */}
                {!googleToken && (
                  <div className="mb-6 bg-blue-50 border border-blue-100 rounded-lg p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3 text-blue-800">
                      <Link className="w-5 h-5" />
                      <span className="text-sm font-medium">Connect Google Tasks to enable full sync</span>
                    </div>
                    <button 
                      onClick={handleLogin}
                      className="text-sm bg-white text-blue-600 border border-blue-200 px-4 py-2 rounded-md font-medium hover:bg-blue-50 transition-colors"
                    >
                      Connect
                    </button>
                  </div>
                )}

                {/* Task Input */}
                <form onSubmit={addTask} className="mb-6 flex gap-3">
                  <input 
                    type="text" 
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder={`Add a task to "${taskLists.find(l => l.id === activeListId)?.title || 'list'}"...`}
                    className="flex-1 bg-white border border-gray-300 rounded-lg px-4 py-3 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-shadow shadow-sm"
                  />
                  <button 
                    type="submit"
                    disabled={!newTaskTitle.trim()}
                    className="bg-blue-600 text-white px-6 py-3 rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
                  >
                    Add
                  </button>
                </form>

                {/* Actions */}
                <div className="mb-4 flex justify-between items-center">
                  {googleToken ? (
                    <button
                      onClick={syncWithGoogle}
                      disabled={isSyncing}
                      className="flex items-center gap-2 text-sm font-medium text-blue-600 bg-blue-50 px-4 py-2 rounded-md hover:bg-blue-100 transition-colors disabled:opacity-50"
                    >
                      <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                      {isSyncing ? 'Syncing...' : 'Sync with Google Tasks'}
                    </button>
                  ) : <div />}
                  
                  <button
                    onClick={suggestTasksWithAI}
                    disabled={isGenerating}
                    className="flex items-center gap-2 text-sm font-medium text-purple-600 bg-purple-50 px-4 py-2 rounded-md hover:bg-purple-100 transition-colors disabled:opacity-50"
                  >
                    {isGenerating ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    {isGenerating ? 'Thinking...' : 'Suggest Tasks'}
                  </button>
                </div>

                {/* Task List */}
                <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                  {tasks.length === 0 ? (
                    <div className="p-12 text-center text-gray-500 flex flex-col items-center">
                      <CheckCircle2 className="w-12 h-12 text-gray-300 mb-3" />
                      <p>No tasks in this list yet.</p>
                      <p className="text-sm mt-1">Add one above or ask AI for suggestions!</p>
                    </div>
                  ) : (
                    <ul className="divide-y divide-gray-100">
                      {tasks.map((task) => (
                        <li 
                          key={task.id} 
                          className="flex items-center justify-between p-4 hover:bg-gray-50 transition-colors group"
                        >
                          <div className="flex items-center gap-4 flex-1">
                            <button 
                              onClick={() => toggleTask(task)}
                              className={`flex-shrink-0 transition-colors ${task.completed ? 'text-green-500' : 'text-gray-300 hover:text-gray-400'}`}
                            >
                              {task.completed ? (
                                <CheckCircle2 className="w-6 h-6" />
                              ) : (
                                <Circle className="w-6 h-6" />
                              )}
                            </button>
                            <div className="flex flex-col">
                              <span className={`text-base ${task.completed ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                                  {task.title}
                              </span>
                              {task.createdAt && (
                                <span className="text-xs text-gray-400 mt-0.5">
                                  {format(task.createdAt.toDate(), 'MMM d, yyyy h:mm a')}
                                  {task.googleTaskId && ' • Synced'}
                                </span>
                              )}
                            </div>
                          </div>
                          <button 
                            onClick={() => deleteTask(task)}
                            className="p-2 text-gray-400 opacity-0 group-hover:opacity-100 hover:text-red-500 hover:bg-red-50 rounded-md transition-all"
                            title="Delete task"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col md:flex-row gap-6 h-[calc(100vh-140px)] md:h-[calc(100vh-160px)] overflow-hidden">
              {/* Sidebar: Friends */}
              <div className={`w-full md:w-64 flex-shrink-0 flex flex-col gap-4 ${activeChatFriend ? 'hidden md:flex' : 'flex'}`}>
                {/* Navigation Toggle (Mobile & Sidebar) */}
                <div className="bg-white border border-gray-200 rounded-xl p-2 flex gap-2 shadow-sm">
                  <button
                    onClick={() => setCurrentView('tasks')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${
                      currentView === 'tasks' ? 'bg-blue-50 text-blue-700' : 'text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    <ListIcon className="w-4 h-4" />
                    Tasks
                  </button>
                  <button
                    onClick={() => setCurrentView('chat')}
                    className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${
                      currentView === 'chat' ? 'bg-blue-50 text-blue-700' : 'text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    <Users className="w-4 h-4" />
                    Chat
                  </button>
                </div>

                {/* My ID Card */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
                  <div className="flex items-center justify-between mb-2 px-1">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">My Profile</h3>
                    <button 
                      onClick={() => {
                        setEditDisplayName(userProfile?.displayName || '');
                        setIsEditingProfile(!isEditingProfile);
                      }}
                      className="text-[10px] text-blue-600 font-bold hover:underline"
                    >
                      {isEditingProfile ? 'Cancel' : 'Edit'}
                    </button>
                  </div>

                  {isEditingProfile ? (
                    <form onSubmit={handleUpdateProfile} className="space-y-2">
                      <input 
                        type="text" 
                        value={editDisplayName}
                        onChange={e => setEditDisplayName(e.target.value)}
                        placeholder="Display Name"
                        className="w-full bg-gray-50 border border-gray-200 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <button 
                        type="submit" 
                        className="w-full py-1.5 bg-blue-600 text-white rounded-md text-xs font-bold hover:bg-blue-700"
                      >
                        Save Changes
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center gap-3 mb-3 px-1">
                      <img 
                        src={userProfile?.photoURL || `https://ui-avatars.com/api/?name=${userProfile?.displayName}`} 
                        alt="Me" 
                        className="w-8 h-8 rounded-full bg-gray-200"
                      />
                      <div className="flex flex-col">
                        <span className="text-sm font-bold text-gray-900">{userProfile?.displayName}</span>
                        <span className="text-[10px] text-gray-400">ID: {userProfile?.friendId}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between bg-gray-50 p-2 rounded-lg border border-gray-100 mt-2">
                    <span className="text-[10px] font-bold text-gray-400 uppercase">Share ID</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-blue-600 text-sm">{userProfile?.friendId}</span>
                      <button 
                        onClick={() => {
                          navigator.clipboard.writeText(userProfile?.friendId || '');
                          alert('ID copied to clipboard!');
                        }}
                        className="p-1 hover:bg-gray-200 rounded transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5 text-gray-400" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Add Friend Form */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 px-1 flex items-center gap-2">
                    <UserPlus className="w-4 h-4" />
                    Add Friend
                  </h3>
                  <form onSubmit={handleAddFriend} className="flex gap-2">
                    <input 
                      type="text" 
                      value={newFriendId}
                      onChange={e => setNewFriendId(e.target.value)}
                      placeholder="Enter ID..."
                      className="flex-1 bg-gray-50 border border-gray-200 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button 
                      type="submit" 
                      disabled={!newFriendId.trim()} 
                      className="p-1.5 bg-blue-600 text-white rounded-md disabled:opacity-50 hover:bg-blue-700 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </form>
                </div>

                {/* Friends List */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 flex-1 overflow-y-auto shadow-sm">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 px-1 flex items-center gap-2">
                    <Users className="w-4 h-4" />
                    Friends
                  </h3>
                  {friends.length === 0 ? (
                    <p className="text-xs text-gray-400 text-center py-4">No friends added yet.</p>
                  ) : (
                    <ul className="space-y-1">
                      {friends.map(friend => (
                        <li key={friend.uid}>
                          <button
                            onClick={() => setActiveChatFriend(friend)}
                            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                              activeChatFriend?.uid === friend.uid 
                                ? 'bg-blue-50 text-blue-700' 
                                : 'text-gray-700 hover:bg-gray-100'
                            }`}
                          >
                            <img 
                              src={friend.photoURL || `https://ui-avatars.com/api/?name=${friend.displayName}`} 
                              alt={friend.displayName} 
                              className="w-6 h-6 rounded-full bg-gray-200"
                            />
                            <span className="truncate">{friend.displayName}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Main Content: Chat Window */}
              <div className={`flex-1 bg-white border border-gray-200 rounded-xl flex flex-col min-w-0 shadow-sm overflow-hidden ${!activeChatFriend ? 'hidden md:flex' : 'flex'}`}>
                {activeChatFriend ? (
                  <>
                    {/* Chat Header */}
                    <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                      <div className="flex items-center gap-3">
                        <button 
                          onClick={() => setActiveChatFriend(null)}
                          className="md:hidden p-1.5 text-gray-500 hover:bg-gray-200 rounded-lg transition-colors"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                        <img 
                          src={activeChatFriend.photoURL || `https://ui-avatars.com/api/?name=${activeChatFriend.displayName}`} 
                          alt={activeChatFriend.displayName} 
                          className="w-8 h-8 rounded-full bg-gray-200"
                        />
                        <div>
                          <h4 className="text-sm font-bold text-gray-900">{activeChatFriend.displayName}</h4>
                          <span className="text-[10px] text-gray-400">Online</span>
                        </div>
                      </div>
                    </div>

                    {/* Messages Area */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50/30">
                      {messages.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-gray-400">
                          <MessageSquare className="w-12 h-12 mb-2 opacity-20" />
                          <p className="text-sm">No messages yet. Say hello!</p>
                        </div>
                      ) : (
                        messages.map((msg) => (
                          <div 
                            key={msg.id} 
                            className={`flex ${msg.senderId === user.uid ? 'justify-end' : 'justify-start'}`}
                          >
                            <div 
                              className={`max-w-[85%] md:max-w-[80%] px-4 py-2 rounded-2xl text-sm shadow-sm ${
                                msg.senderId === user.uid 
                                  ? 'bg-blue-600 text-white rounded-tr-none' 
                                  : 'bg-white text-gray-800 border border-gray-100 rounded-tl-none'
                              }`}
                            >
                              <p className="break-words">{msg.text}</p>
                              <span className={`text-[10px] mt-1 block ${msg.senderId === user.uid ? 'text-blue-100' : 'text-gray-400'}`}>
                                {msg.createdAt ? format(msg.createdAt.toDate(), 'h:mm a') : '...'}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Message Input */}
                    <div className="p-4 border-t border-gray-100 bg-white">
                      {actionError && (
                        <div className="mb-2 px-3 py-1.5 bg-red-50 text-red-600 text-xs rounded-md flex justify-between items-center">
                          <span>{actionError}</span>
                          <button onClick={() => setActionError(null)} className="font-bold">×</button>
                        </div>
                      )}
                      <form onSubmit={handleSendMessage} className="flex gap-2">
                        <input 
                          type="text" 
                          value={newMessageText}
                          onChange={e => setNewMessageText(e.target.value)}
                          placeholder="Type a message..."
                          className="flex-1 bg-gray-50 border border-gray-200 rounded-full px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <button 
                          type="submit" 
                          disabled={!newMessageText.trim() || isSending} 
                          className="p-2.5 bg-blue-600 text-white rounded-full disabled:opacity-50 hover:bg-blue-700 transition-colors shadow-sm flex items-center justify-center min-w-[40px]"
                        >
                          {isSending ? (
                            <Loader2 className="w-5 h-5 animate-spin" />
                          ) : (
                            <Send className="w-5 h-5" />
                          )}
                        </button>
                      </form>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-gray-400 p-12 text-center">
                    <div className="w-20 h-20 bg-gray-50 rounded-full flex items-center justify-center mb-6">
                      <MessageSquare className="w-10 h-10 opacity-20" />
                    </div>
                    <h3 className="text-lg font-bold text-gray-900 mb-2">Your Messages</h3>
                    <p className="text-sm max-w-xs">Select a friend from the sidebar to start a conversation or add a new friend using their ID.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </ErrorBoundary>
  );
}
