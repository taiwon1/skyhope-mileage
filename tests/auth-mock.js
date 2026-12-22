// Synthetic credentials for offline browser tests only. Never used by the deployed app.
const key = "test-user";
let storage = sessionStorage;
const auth = { currentUser: JSON.parse(localStorage.getItem(key) || sessionStorage.getItem(key) || "null") };
const callbacks = [];
export const getAuth = () => auth;
export const EmailAuthProvider = {credential: (email,password) => ({email,password})};
export const reauthenticateWithCredential = async (user, credential) => {
  if (user.email !== credential.email || credential.password !== 'student-test') throw Error('invalid');
};
export const updatePassword = async () => {};
export const sendPasswordResetEmail = async () => {};
export const browserSessionPersistence = {};
export const browserLocalPersistence = {};
export const setPersistence = async (_, mode) => { storage = mode === browserLocalPersistence ? localStorage : sessionStorage; };
function update(user) {
  auth.currentUser = user;
  callbacks.forEach(fn => fn(user));
}
window.addEventListener("storage", event => {
  if (event.key === key) update(JSON.parse(event.newValue || "null"));
});
export async function createUserWithEmailAndPassword(_, email) {
  const user = { uid: "test-student", email };
  storage.setItem(key, JSON.stringify(user));
  update(user);
  return { user };
}
export function onAuthStateChanged(_, callback) {
  callbacks.push(callback); queueMicrotask(()=>callback(auth.currentUser));
  return () => callbacks.splice(callbacks.indexOf(callback),1);
}
export async function signInWithEmailAndPassword(_, email, password) {
  window.__signInCalls = (window.__signInCalls || 0) + 1;
  if (window.__authFailure) throw Object.assign(Error('test failure'),{code:window.__authFailure});
  const uid = email === 'sky@skyhope.example' && password === 'sky-test-fixture' ? 'test-admin'
    : email === 'tc@skyhope.example' && password === 'tc-test-fixture' ? 'test-teacher'
    : email === 'student1@students.skyhope.example' && password === 'student-test' ? 'test-student' : null;
  if (!uid) throw Object.assign(Error('invalid'),{code:'auth/invalid-credential'});
  storage.setItem(key, JSON.stringify({uid,email}));
  update({ uid, email });
  return { user:auth.currentUser };
}
export async function signOut() {
  localStorage.removeItem(key);
  sessionStorage.removeItem(key);
  update(null);
}
window.__testAuth = auth;
