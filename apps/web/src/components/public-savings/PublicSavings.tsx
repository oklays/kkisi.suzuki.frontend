'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BarChart3, Check, CircleAlert, CircleCheck, Download, LockKeyhole, Mail, MessageCircle, ShieldCheck } from 'lucide-react';
import { consumeFragmentToken, downloadPdf, freezeSubmission, requestJson, rupiah, SavingsApiError, submissionBody, validateDraft } from './client';
import type { SavingsForm, SubmissionSnapshot } from './client';
import { SignaturePad } from './SignaturePad';
import { CurrencyInput } from '../money/CurrencyInput.tsx';
import { formatRupiahTerbilang } from '../money/format';

const base='/api/public/simpanan-sukarela';
type State='LOADING'|'VERIFICATION_REQUIRED'|'READY'|'CONSUMED'|'EXPIRED'|'REVOKED'|'INVALID'|'UNAVAILABLE'|'SUBMITTED';
interface Contact { channel: 'WHATSAPP'|'EMAIL'; destination: string }
interface Validation { state: State; savingsType?: string; currentDeduction?: string; form?: SavingsForm; reference?: string; canVerifyReceipt?: boolean; contact?: Contact|null }
interface Receipt { reference: string; savingsType: string; artifactState: 'PENDING'|'READY'; pdfAvailable?: boolean }
const terminal: Partial<Record<State,[string,string]>>={
  INVALID:['Tautan tidak valid','Buka tautan lengkap yang dikirim oleh petugas koperasi. Jika masih bermasalah, minta tautan baru.'],
  EXPIRED:['Masa berlaku tautan berakhir','Hubungi petugas koperasi untuk mendapatkan tautan baru.'],
  REVOKED:['Tautan telah dinonaktifkan','Hubungi petugas koperasi jika Anda masih membutuhkan bantuan.'],
  UNAVAILABLE:['Halaman belum dapat dimuat','Coba lagi beberapa saat lagi atau hubungi petugas koperasi.'],
};
export default function PublicSavings({mode='LOCAL_SYNTHETIC'}:{mode?:'LOCAL_SYNTHETIC'|'LOCAL_REPLICA_UAT'|'PRODUCTION'}={}) {
  const token=useRef<string | null>(null), proof=useRef(''), snapshot=useRef<SubmissionSnapshot | null>(null);
  const canvas=useRef<HTMLCanvasElement>(null), errorRef=useRef<HTMLDivElement>(null), heading=useRef<HTMLHeadingElement>(null);
  const codeInput=useRef<HTMLInputElement>(null);
  const [state,setState]=useState<State>('LOADING'),[form,setForm]=useState<SavingsForm | null>(null);
  const [busy,setBusy]=useState(false),[errors,setErrors]=useState<string[]>([]),[code,setCode]=useState(''),[challenge,setChallenge]=useState('');
  const [amount,setAmount]=useState(''),[signature,setSignature]=useState(false),[consent,setConsent]=useState(false),[review,setReview]=useState(false);
  const [frozen,setFrozen]=useState(false),[receipt,setReceipt]=useState<Receipt | null>(null),[canVerifyReceipt,setCanVerifyReceipt]=useState(false);
  const [savingsType,setSavingsType]=useState('');
  const [retryUntil,setRetryUntil]=useState(0),[seconds,setSeconds]=useState(0);
  const [contact,setContact]=useState<Contact|null>(null);
  const [currentDeduction,setCurrentDeduction]=useState<string|null>(null);
  const headers=(): Record<string,string>=>({Authorization:`Bearer ${token.current ?? ''}`,...(proof.current?{'X-Public-Proof':proof.current}:{})});
  function handleError(error: unknown) {
    const api=error instanceof SavingsApiError?error:null;
    if(api?.retryAfterSeconds){setRetryUntil(Date.now()+api.retryAfterSeconds*1000);setSeconds(api.retryAfterSeconds);}
    if(api?.code==='FORM_CHANGED'){snapshot.current=null;setFrozen(false);setReview(false);setConsent(false);setSignature(false);setForm(null);setState('LOADING');void validate().catch(()=>setState('UNAVAILABLE'));}
    else if(api && /REVOKED/.test(api.code)) {setState('REVOKED');setForm(null);}
    else if(api && /^(EXPIRED|TOKEN_EXPIRED|LINK_EXPIRED)$/.test(api.code)) {setState('EXPIRED');setForm(null);}
    else if(api && /^(INVALID|INVALID_TOKEN|TOKEN_INVALID|LINK_INVALID)$/.test(api.code)) {setState('INVALID');setForm(null);}
    else if(api && /PROOF|VERIFICATION_REQUIRED|VERIFICATION_EXPIRED/.test(api.code)) {proof.current='';setChallenge('');setCode('');setState('VERIFICATION_REQUIRED');}
    if (mode === 'PRODUCTION' && api?.code === 'DELIVERY_UNAVAILABLE') {
      setChallenge(''); setCode('');
      setErrors([contact?.channel === 'WHATSAPP' ? 'Kode belum bisa dikirim ke WhatsApp Anda. Coba lagi nanti atau hubungi petugas koperasi.' : 'Kode belum bisa dikirim. Coba lagi nanti atau hubungi petugas koperasi.']);
      return;
    }
    setErrors([api?.message ?? 'Koneksi terputus. Coba lagi. Isian tetap tersedia selama halaman ini terbuka.']);
  }
  async function validate() {
    const data=await requestJson<Validation>(`${base}/validate`,{method:'POST',headers:headers()});
    if(data.state==='READY' && !data.form) throw new SavingsApiError('UNAVAILABLE',503);
    setState(data.state); setSavingsType(data.savingsType ?? data.form?.savingsType ?? ''); if(data.form) setForm(data.form); setCanVerifyReceipt(Boolean(data.canVerifyReceipt)); if(data.contact) setContact(data.contact);
    setCurrentDeduction(data.state==='VERIFICATION_REQUIRED' && data.savingsType==='SIMPANAN WAJIB' ? data.currentDeduction ?? null : null);
    if(data.state==='CONSUMED' && proof.current) await refreshReceipt();
  }
  async function run(action:()=>Promise<void>) { if(busy) return; setBusy(true);setErrors([]);try{await action();}catch(error){handleError(error);}finally{setBusy(false);} }
  async function refreshReceipt() { setReceipt(await requestJson<Receipt>(`${base}/receipt`,{method:'POST',headers:headers()})); }
  useEffect(()=>{
    if(token.current!==null) return;
    token.current=consumeFragmentToken(window.location,window.history);
    if(!token.current){Promise.resolve().then(()=>setState('INVALID'));return;}
    void validate().catch(error=>{setState('UNAVAILABLE');handleError(error);});
    // Credentials are consumed once, and never written to persistent browser storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  useEffect(()=>{if(errors.length)errorRef.current?.focus();},[errors]);
  // Opening a different private link in the same tab must discard every credential/draft from the previous member.
  useEffect(()=>{const changed=()=>{if(window.location.hash)window.location.reload();};window.addEventListener('hashchange',changed);return ()=>window.removeEventListener('hashchange',changed);},[]);
  useEffect(()=>{
    if(state==='READY' || state==='SUBMITTED' || state==='CONSUMED')heading.current?.focus();
  },[review,state]);
  useEffect(()=>{
    if(challenge && state==='VERIFICATION_REQUIRED')codeInput.current?.focus();
  },[challenge,state]);
  useEffect(()=>{
    if(state!=='READY' || !snapshot.current || !canvas.current) return;
    const element=canvas.current;
    void createImageBitmap(snapshot.current.signature).then(image=>{element.getContext('2d')?.drawImage(image,0,0);image.close();}).catch(()=>{});
  },[state]);
  useEffect(()=>{
    if(!retryUntil) return;
    const timer=setInterval(()=>setSeconds(Math.max(0,Math.ceil((retryUntil-Date.now())/1000))),1000);
    return ()=>clearInterval(timer);
  },[retryUntil]);
  async function sendCode() { await run(async()=>{const data=await requestJson<{challengeRef:string;retryAfterSeconds:number;channel?:Contact['channel'];destination?:string}>(`${base}/verification-challenges`,{method:'POST',headers:headers()});if(data.channel&&data.destination)setContact({channel:data.channel,destination:data.destination});setChallenge(data.challengeRef);setCode('');setRetryUntil(Date.now()+data.retryAfterSeconds*1000);setSeconds(data.retryAfterSeconds);}); }
  async function verify(event:FormEvent) {
    event.preventDefault(); if(!/^\d{6}$/.test(code)){setErrors(['Isi kode verifikasi 6 digit.']);return;}
    await run(async()=>{const data=await requestJson<{proof:string}>(`${base}/verification-challenges/verify`,{method:'POST',headers:{...headers(),'Content-Type':'application/json'},body:JSON.stringify({challengeRef:challenge,code})});proof.current=data.proof;setCode('');await validate();});
  }
  async function reviewDraft(event:FormEvent) {
    event.preventDefault(); if(!form || busy) return;
    const next=validateDraft(amount,signature,consent,form);setErrors(next);if(next.length)return;
    setReview(true);
  }
  async function submit() {
    if(!form) return;
    await run(async()=>{
      if(!snapshot.current){
        const element=canvas.current;
        if(!element) throw new SavingsApiError('SIGNATURE_INVALID',422);
        const blob=await new Promise<Blob|null>(resolve=>element.toBlob(resolve,'image/png'));
        if(!blob) throw new SavingsApiError('SIGNATURE_INVALID',422);
        snapshot.current=freezeSubmission(amount,form,blob,crypto.randomUUID());setFrozen(true);
      }
      try {
        const data=await requestJson<Receipt>(`${base}/submissions`,{method:'POST',headers:{...headers(),'Idempotency-Key':snapshot.current.idempotencyKey},body:submissionBody(snapshot.current)});
        setReceipt(data);setState('SUBMITTED');
      } catch(error) {
        if(error instanceof SavingsApiError && [400,422].includes(error.status)){snapshot.current=null;setFrozen(false);}
        throw error;
      }
    });
  }
  const receiptMode = state === 'SUBMITTED' || state === 'CONSUMED';
  const wajib = savingsType === 'SIMPANAN WAJIB';
  const landing = wajib && state === 'VERIFICATION_REQUIRED' && !canVerifyReceipt;
  const verifiedForm = state === 'READY' ? form : null;
  const step = receiptMode ? 2 : verifiedForm ? (review ? 2 : 1) : 0;
  const complete = Boolean(receiptMode && receipt);
  const period = verifiedForm ? new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(verifiedForm.requestedPeriod.year, verifiedForm.requestedPeriod.month - 1, 1))) : '';
  const channel = contact?.channel === 'WHATSAPP' ? 'nomor WhatsApp' : 'email';
  const ContactIcon = contact?.channel === 'WHATSAPP' ? MessageCircle : Mail;

  return (
    <div className="pss-page pss-member" data-landing={landing}>
      <header className="pss-header">
        <div className="pss-brand">
          <span aria-hidden="true">K</span>
          <div><strong>KKISI</strong><small>Koperasi Karyawan Suzuki</small></div>
        </div>
        <span className="pss-private">Layanan anggota</span>
      </header>
      <main className="pss-main">
        {mode === 'LOCAL_REPLICA_UAT' && (
          <aside className="pss-info" role="note">
            <strong>LOCAL REPLICA UAT · SIMULASI</strong>
            <p>Data anggota berasal dari replika lokal. OTP simulasi tersedia pada terminal operator (capture lokal), bukan verifikasi kontak asli. Pengajuan ini hanya simulasi lokal.</p>
          </aside>
        )}
        <div className="pss-heading" data-landing={landing}>
          <span className="pss-eyebrow">Simpanan anggota</span>
          <div className="pss-heading-copy">
            {landing ? (
              <>
                <h1>Tingkatkan Simpanan Wajib Anda</h1>
                <p>Bangun simpanan yang lebih besar untuk rencana masa depan Anda.</p>
              </>
            ) : (
              <>
                <h1>Pengajuan {savingsType ? savingsType.toLocaleLowerCase('id-ID') : 'simpanan'}</h1>
                {verifiedForm && <p>{review ? 'Periksa kembali isian Anda sebelum mengirim.' : 'Tentukan nominal potongan baru dan lengkapi pengajuan Anda.'}</p>}
              </>
            )}
          </div>
        </div>

        {landing && (
          <>
            {currentDeduction !== null && (
              <section className="pss-deduction" aria-labelledby="pss-current-deduction-title">
                <span className="pss-jar" aria-hidden="true" />
                <div className="pss-deduction-copy">
                  <h2 id="pss-current-deduction-title">Potongan Simpanan Wajib saat ini</h2>
                  <div className="pss-deduction-value"><strong>{rupiah(currentDeduction)}</strong><span>/bulan</span></div>
                </div>
              </section>
            )}
            <section className="pss-benefit" aria-labelledby="pss-benefit-title">
              <span className="pss-icon-tile" aria-hidden="true"><BarChart3 /></span>
              <div>
                <h2 id="pss-benefit-title">Mulai dari langkah kecil, untuk manfaat jangka panjang.</h2>
                <p>Ajukan kenaikan sesuai kemampuan Anda dan tambah simpanan secara bertahap setiap bulan.</p>
              </div>
            </section>
          </>
        )}

        <ol className="pss-steps" aria-label="Tahapan pengajuan">
          {['Verifikasi', 'Isi pengajuan', 'Tinjau & kirim'].map((label, index) => (
            <li key={label} aria-current={!complete && step === index ? 'step' : undefined} data-complete={complete || index < step}>
              <span className="pss-step-number" aria-hidden="true">{complete || index < step ? <Check size={17} /> : index + 1}</span>
              <span className="pss-step-label">{label}</span>
            </li>
          ))}
        </ol>

        {errors.length > 0 && (
          <div className="pss-error" ref={errorRef} tabIndex={-1} role="alert">
            <strong>Periksa permintaan Anda</strong>
            <ul>{errors.map(error => <li key={error}>{error}</li>)}</ul>
          </div>
        )}

        {state === 'LOADING' && (
          <section className="pss-card pss-centered" role="status" aria-busy="true"><h2>Memeriksa tautan…</h2></section>
        )}

        {terminal[state] && (
          <section className="pss-card pss-centered">
            <span className="pss-icon-tile" aria-hidden="true"><CircleAlert /></span>
            <h2>{terminal[state]?.[0]}</h2>
            <p>{terminal[state]?.[1]}</p>
            {state === 'UNAVAILABLE' && <button disabled={busy} onClick={() => run(validate)}>Coba lagi</button>}
          </section>
        )}

        {receiptMode && (
          <section className="pss-card pss-centered">
            <span className="pss-icon-tile" aria-hidden="true">{receipt ? <CircleCheck /> : <LockKeyhole />}</span>
            <h2 ref={heading} tabIndex={-1}>{state === 'SUBMITTED' ? 'Pengajuan telah tercatat' : 'Tautan telah digunakan'}</h2>
            <p>Petugas koperasi akan memproses pengajuan. Nominal dan periode efektif potongan mengikuti hasil pemeriksaan.</p>
            {receipt ? (
              <>
                <dl className="pss-receipt">
                  <div><dt>Nomor referensi</dt><dd>{receipt.reference}</dd></div>
                  <div><dt>Jenis simpanan</dt><dd>{receipt.savingsType}</dd></div>
                  <div><dt>Bukti PDF</dt><dd role="status">{receipt.artifactState === 'READY' ? 'Tersedia' : 'Sedang disiapkan'}</dd></div>
                </dl>
                <div className="pss-actions">
                  <button className="pss-secondary" disabled={busy} onClick={() => run(refreshReceipt)}>Perbarui status bukti</button>
                  {(receipt.pdfAvailable || receipt.artifactState === 'READY') && (
                    <button disabled={busy} onClick={() => run(() => downloadPdf(`${base}/pdf`, headers(), `bukti-${(receipt.savingsType || savingsType).toLowerCase().replaceAll(' ', '-')}.pdf`))}>
                      <Download size={19} aria-hidden="true" /> Unduh bukti PDF
                    </button>
                  )}
                </div>
              </>
            ) : canVerifyReceipt ? (
              <button disabled={busy} onClick={() => { setState('VERIFICATION_REQUIRED'); setChallenge(''); }}>
                Verifikasi untuk melihat bukti
              </button>
            ) : <p>Hubungi petugas koperasi untuk memeriksa pengajuan atau mendapatkan kembali bukti Anda.</p>}
          </section>
        )}

        {state === 'VERIFICATION_REQUIRED' && (
          <section className="pss-card pss-verify" aria-labelledby="pss-verification-title">
            <div className="pss-verify-intro">
              <span className="pss-icon-tile pss-shield" aria-hidden="true"><ShieldCheck /></span>
              <div className="pss-verify-copy">
                <h2 id="pss-verification-title">{challenge ? 'Masukkan kode verifikasi' : 'Verifikasi anggota'}</h2>
                <p id="pss-code-help">
                  {mode === 'LOCAL_REPLICA_UAT'
                    ? 'Kode simulasi tersedia di terminal operator.'
                    : contact
                      ? `Kode verifikasi ${challenge ? 'telah dikirim' : 'akan dikirim'} ke ${channel} Anda yang terdaftar di koperasi.`
                      : `Kode verifikasi ${challenge ? 'telah dikirim' : 'akan dikirim'} ke kontak yang dikonfirmasi koperasi.`}
                </p>
                {contact && mode !== 'LOCAL_REPLICA_UAT' && (
                  <div className="pss-contact" id="pss-code-destination"><ContactIcon size={23} aria-hidden="true" /><bdi>{contact.destination}</bdi></div>
                )}
              </div>
            </div>
            {challenge ? (
              <>
                <form onSubmit={verify}>
                  <label htmlFor="pss-code">Kode verifikasi 6 digit</label>
                  <input
                    ref={codeInput}
                    id="pss-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    enterKeyHint="go"
                    aria-describedby={contact && mode !== 'LOCAL_REPLICA_UAT' ? 'pss-code-help pss-code-destination' : 'pss-code-help'}
                    value={code}
                    onChange={event => setCode(event.target.value)}
                    maxLength={6}
                    disabled={busy}
                    required
                  />
                  <button disabled={busy}>{busy ? 'Memproses…' : 'Verifikasi & lanjutkan'} <ArrowRight size={21} aria-hidden="true" /></button>
                </form>
                <button className="pss-secondary pss-resend" disabled={busy || seconds > 0} onClick={sendCode}>
                  Kirim ulang kode{seconds > 0 ? ` (${seconds} dtk)` : ''}
                </button>
              </>
            ) : (
              <button className="pss-send-code" disabled={busy || seconds > 0} onClick={sendCode}>
                {busy ? 'Mengirim kode…' : 'Kirim kode verifikasi'}{seconds > 0 ? ` (${seconds} dtk)` : ''} <ArrowRight size={24} aria-hidden="true" />
              </button>
            )}
            <p className="pss-security"><LockKeyhole size={18} aria-hidden="true" /> Jangan bagikan kode atau tautan ini kepada siapa pun.</p>
          </section>
        )}

        {verifiedForm && (
          <>
            {wajib && !review && (
              <section className="pss-deduction pss-deduction-verified" aria-labelledby="pss-wajib-hero-title">
                <span className="pss-jar" aria-hidden="true" />
                <div className="pss-deduction-copy">
                  <h2 id="pss-wajib-hero-title" ref={heading} tabIndex={-1}>Potongan Simpanan Wajib Anda saat ini</h2>
                  <div className="pss-deduction-value">
                    <strong data-testid="pss-wajib-current">{rupiah(verifiedForm.originalDeduction)}</strong>
                    {verifiedForm.originalDeduction !== null && <span>/bulan</span>}
                  </div>
                </div>
              </section>
            )}
            <div className="pss-grid" data-review={review} data-wajib={wajib}>
              <aside className="pss-details">
                <section className="pss-card pss-member-data">
                  <h2>Data anggota</h2>
                  <dl>
                    <div><dt>Nama anggota</dt><dd>{verifiedForm.memberName}</dd></div>
                    <div><dt>NIK tersamarkan</dt><dd>{verifiedForm.maskedIdentifier}</dd></div>
                    <div><dt>Bagian</dt><dd>{verifiedForm.sectionName}</dd></div>
                    <div><dt>Jenis simpanan</dt><dd>{verifiedForm.savingsType}</dd></div>
                  </dl>
                </section>
                {!review && (
                  <section className="pss-card pss-summary">
                    <h2>Potongan {verifiedForm.savingsType.toLowerCase().replace('simpanan ', '')}</h2>
                    {!wajib && <div className="pss-old">Potongan sebelumnya<strong>{rupiah(verifiedForm.originalDeduction)}</strong></div>}
                    <div className="pss-new">Potongan baru<strong>{rupiah(amount)}</strong><small>per bulan yang dimohonkan</small></div>
                    <p className="pss-help">Pengajuan akan diperiksa koperasi sebelum potongan gaji berubah.</p>
                  </section>
                )}
              </aside>
              <div className="pss-form-column">
                {review && (
                  <section className="pss-card pss-review">
                    <h2 ref={heading} tabIndex={-1}>Tinjau pengajuan</h2>
                    <p>Pastikan nominal, periode, dan tanda tangan sesuai dengan pengajuan Anda.</p>
                    <dl className="pss-comparison">
                      <div><dt>Potongan sebelumnya per bulan</dt><dd>{rupiah(verifiedForm.originalDeduction)}</dd></div>
                      <div>
                        <dt>Potongan baru per bulan</dt>
                        <dd>{rupiah(amount)}<small className="pss-terbilang">Terbilang: {formatRupiahTerbilang(amount, { fallback: '—' })}</small></dd>
                      </div>
                    </dl>
                    <dl><div><dt>Periode permohonan</dt><dd>{period}</dd></div></dl>
                    <p className="pss-consent-copy">{verifiedForm.consentText}</p>
                    <p className="pss-help">Persetujuan telah dicentang. Versi {verifiedForm.consentVersion}.</p>
                    {frozen && (
                      <p className="pss-info">Pengiriman belum dapat dipastikan. Gunakan “Coba kirim kembali” untuk mengirim permohonan yang sama. Jangan tutup atau muat ulang halaman ini.</p>
                    )}
                  </section>
                )}
                <form id="pss-draft-form" className="pss-card pss-form" onSubmit={reviewDraft} hidden={review}>
                  <h2 ref={review || wajib ? undefined : heading} tabIndex={-1}>Rencana potongan</h2>
                  <div>
                    <label htmlFor="pss-amount">Nominal potongan baru (rupiah) <span aria-hidden="true">*</span></label>
                    <CurrencyInput
                      id="pss-amount" allowDecimals={false} maxIntegerDigits={16} value={amount}
                      onValueChange={value => { setAmount(value); setErrors([]); }}
                      placeholder="0" aria-required="true" aria-describedby="pss-amount-help"
                    />
                    <p className="pss-help" id="pss-amount-help">
                      Minimum {rupiah(verifiedForm.policy.minAmount)}, maksimum {rupiah(verifiedForm.policy.maxAmount)}, kelipatan {rupiah(verifiedForm.policy.increment)}. Nilai baru harus berbeda dari potongan sebelumnya.
                    </p>
                  </div>
                  <div className="pss-info">
                    <strong>Periode permohonan {period}</strong>
                    <p>Potongan baru mengikuti hasil pemeriksaan koperasi dan jadwal penggajian.</p>
                  </div>
                  <div className="pss-consent">
                    <input id="pss-consent" type="checkbox" checked={consent} onChange={event => { setConsent(event.target.checked); setErrors([]); }} aria-required="true" />
                    <label htmlFor="pss-consent">{verifiedForm.consentText}</label>
                  </div>
                  <p className="pss-help pss-consent-version">Versi persetujuan {verifiedForm.consentVersion}.</p>
                </form>
                <section className="pss-card pss-signature-card">
                  <SignaturePad canvasRef={canvas} onChange={value => { setSignature(value); setErrors([]); }} disabled={busy || review} readOnly={review} />
                  {review ? (
                    <div className="pss-actions">
                      <button className="pss-secondary" disabled={busy || frozen} onClick={() => setReview(false)}><ArrowLeft size={18} aria-hidden="true" /> Ubah isian</button>
                      <button disabled={busy} onClick={submit}>{busy ? 'Mengirim…' : frozen ? 'Coba kirim kembali' : 'Kirim pengajuan'} <ArrowRight size={19} aria-hidden="true" /></button>
                    </div>
                  ) : (
                    <button className="pss-review-button" type="submit" form="pss-draft-form">Tinjau pengajuan <ArrowRight size={19} aria-hidden="true" /></button>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </main>
      <footer className="pss-footer">Koperasi Karyawan Suzuki</footer>
    </div>
  );
}
