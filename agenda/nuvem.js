// Contas e banco do site. Quem decide o acesso são as regras do Firestore:
// cada cliente só alcança usuarios/{a própria conta}; só o dono alcança a agenda.
import * as fb from './firebase.js';
import { FIREBASE_CONFIG } from './config.js';

const app = fb.initializeApp(FIREBASE_CONFIG);
const auth = fb.getAuth(app);
const fs = fb.initializeFirestore(app, { ignoreUndefinedProperties: true });
if (FIREBASE_CONFIG.emulador) {
  fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  fb.connectFirestoreEmulator(fs, '127.0.0.1', 8080);
}
auth.languageCode = 'pt';

// O banco responde se a conta é a do dono: só ele consegue ler este documento.
async function ehDono() {
  try { await fb.getDoc(fb.doc(fs, 'acesso', 'dono')); return true; }
  catch (e) { if (e.code === 'permission-denied') return false; throw e; }
}
const lembrar = v => { try { v ? localStorage.setItem('conta', v) : localStorage.removeItem('conta') } catch {} };

// Quem está conectado: { nome, email, dono } ou null.
export async function sessao() {
  const u = auth.currentUser || await new Promise(ok => { const parar = fb.onAuthStateChanged(auth, x => { parar(); ok(x) }) });
  if (!u) { lembrar(''); return null }
  const dono = await ehDono(); lembrar(dono ? 'dono' : 'cliente');
  return { nome: u.displayName || '', email: u.email, dono };
}
export async function entrarGoogle() {
  const p = new fb.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
  await fb.signInWithPopup(auth, p); return sessao();
}
export async function entrarSenha(email, senha) { await fb.signInWithEmailAndPassword(auth, email.trim(), senha); return sessao(); }
export async function criarConta(nome, email, senha) {
  const { user } = await fb.createUserWithEmailAndPassword(auth, email.trim(), senha);
  await fb.sendEmailVerification(user).catch(() => {});
  await salvarDados({ nome: nome.trim() }); return sessao();
}
export const mandarSenha = email => fb.sendPasswordResetEmail(auth, email.trim());
export async function sair() { lembrar(''); await fb.signOut(auth); }
export const aoSair = fn => fb.onAuthStateChanged(auth, u => { if (!u) fn() });

// Minha conta: dados e pedidos da própria pessoa.
const eu = () => fb.doc(fs, 'usuarios', auth.currentUser.uid);
const meus = () => fb.collection(eu(), 'pedidos');
export async function dados() { const s = await fb.getDoc(eu()); return s.exists() ? s.data() : {}; }
export const salvarDados = d => fb.setDoc(eu(), d, { merge: true });
export const guardarPedido = p => fb.setDoc(fb.doc(meus()), { ...p, criadoEm: new Date().toISOString() });
export async function pedidos() {
  const s = await fb.getDocs(meus());
  return s.docs.map(d => ({ ...d.data(), id: d.id })).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm));
}
export const apagarPedido = id => fb.deleteDoc(fb.doc(meus(), id));
export async function apagarConta() {
  // O Firebase só apaga a conta com login recente; confere antes de tirar os dados.
  if (Date.now() - new Date(auth.currentUser.metadata.lastSignInTime) > 4 * 60e3) throw { code: 'auth/requires-recent-login' };
  const s = await fb.getDocs(meus()); for (const d of s.docs) await fb.deleteDoc(d.ref);
  await fb.deleteDoc(eu()); await auth.currentUser.delete(); lembrar('');
}

// Banco no formato que a agenda usa: coleção, documento, set, get, delete e onSnapshot.
const docRef = r => ({
  id: r.id,
  set: d => fb.setDoc(r, JSON.parse(JSON.stringify(d))),
  get: async () => { const s = await fb.getDoc(r); return { exists: s.exists(), data: () => s.data() } },
  delete: () => fb.deleteDoc(r),
  collection: n => colRef(fb.collection(r, n)),
});
const colRef = c => ({ doc: id => docRef(id ? fb.doc(c, id) : fb.doc(c)), onSnapshot: (ok, erro) => fb.onSnapshot(c, ok, erro) });
export const db = { collection: n => colRef(fb.collection(fs, n)), doc: p => docRef(fb.doc(fs, p)) };
