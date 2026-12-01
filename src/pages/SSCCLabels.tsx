import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { Header } from '@/components/Header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { useNavigate } from 'react-router-dom';
import { Home, Settings, Printer, Plus, History, Package, Layers, ChevronRight, ChevronDown } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';

// ── GS1 ───────────────────────────────────────────────────────────────────────
function calcolaCheckDigit(d: string): number {
  let s = 0;
  for (let i = 0; i < d.length; i++) s += parseInt(d[d.length-1-i]) * (i%2===0?3:1);
  return (10-(s%10))%10;
}
function generaSSCC(est: string, pfx: string, n: number): string {
  const sl = 17 - est.length - pfx.length;
  if (sl<1) return 'CONFIG_INVALIDA';
  const base = est + pfx + String(n).padStart(sl,'0');
  return base.length!==17 ? 'LEN_INVALIDA' : base+calcolaCheckDigit(base);
}
const fmtSSCC = (s: string) => s.length===18 ? `(00) ${s}` : s;

// ── Calcolo produzione ────────────────────────────────────────────────────────
interface Calcolo {
  pezziTotali: number;
  scatoloniTotali: number;
  scatoloniCompleti: number;
  pezziRimanenti: number;
  bancaliTotali: number;
  bancali: { n:number; scatoloni:number; pezziTotBancale:number; haIncompl:boolean; pezziIncompl:number }[];
}
function calcola(fogli:number, resa:number, pzScat:number, scatBanc:number): Calcolo | null {
  if (!fogli||!resa||!pzScat||!scatBanc) return null;
  const pezziTotali = fogli * resa;
  const scatoloniCompleti = Math.floor(pezziTotali / pzScat);
  const pezziRimanenti = pezziTotali % pzScat;
  const scatoloniTotali = scatoloniCompleti + (pezziRimanenti>0?1:0);
  const bancaliTotali = Math.ceil(scatoloniTotali / scatBanc);
  const bancali = [];
  for (let b=1; b<=bancaliTotali; b++) {
    const startScat = (b-1)*scatBanc + 1;
    const endScat = Math.min(b*scatBanc, scatoloniTotali);
    const scatoloni = endScat - startScat + 1;
    const isUltimoScat = endScat === scatoloniTotali && pezziRimanenti>0;
    const scatoloniComplBancale = isUltimoScat ? scatoloni-1 : scatoloni;
    const pezziTotBancale = scatoloniComplBancale*pzScat + (isUltimoScat?pezziRimanenti:0);
    bancali.push({ n:b, scatoloni, pezziTotBancale, haIncompl:isUltimoScat, pezziIncompl:pezziRimanenti });
  }
  return { pezziTotali, scatoloniTotali, scatoloniCompleti, pezziRimanenti, bancaliTotali, bancali };
}

// ── Barcode ───────────────────────────────────────────────────────────────────
function Barcode({ value, h=55 }: { value:string; h?:number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!ref.current||!value) return;
    const render = () => (window as any).JsBarcode(ref.current, value, {
      format:'CODE128', displayValue:false, width:2, height:h, margin:3, background:'#fff', lineColor:'#000'
    });
    if ((window as any).JsBarcode) { render(); return; }
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jsbarcode/3.11.6/JsBarcode.all.min.js';
    s.onload = render; document.head.appendChild(s);
  }, [value, h]);
  return <canvas ref={ref} style={{ maxWidth:'100%' }} />;
}

// ── Etichetta Scatolone (fedele allo screenshot) ────────────────────────────
interface ScatData { cliente:string;fornitore:string;codice:string;descrizione:string;ordineNr:string;data:string;lotto:string;quantita:number;numScat:number;totScat:number;ssccPallet:string; }
function EtScat({ d }: { d:ScatData }) {
  const BLUE = '#1a3c8c';
  const cell = (label: string, value: React.ReactNode, opts?: { bold?:boolean; large?:boolean; small?:boolean; greenBottom?:boolean }) => (
    <tr style={{ borderBottom: opts?.greenBottom ? '2.5px solid #2e7d32' : `1px solid ${BLUE}33` }}>
      <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', paddingRight:'1mm', color:'#000', width:'32%', verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif', borderRight:`1px solid ${BLUE}55` }}>
        {label}
      </td>
      <td style={{ fontSize: opts?.large ? '12pt' : opts?.small ? '7pt' : '9pt', fontWeight: opts?.bold ? 'bold' : 'normal', paddingLeft:'2mm', fontStyle: opts?.large ? 'italic' : 'normal', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle' }}>
        {value}
      </td>
    </tr>
  );

  return (
    <div style={{ width:'150mm', height:'100mm', border:`2.5px solid ${BLUE}`, boxSizing:'border-box', background:'#fff', fontFamily:'Calibri,Arial,sans-serif', pageBreakAfter:'always', flexShrink:0, display:'flex', flexDirection:'column' }}>
      <table style={{ width:'100%', borderCollapse:'collapse', flex:1, tableLayout:'fixed' }}>
        <colgroup>
          <col style={{ width:'32%' }}/>
          <col style={{ width:'38%' }}/>
          <col style={{ width:'30%' }}/>
        </colgroup>
        <tbody>
          {/* Righe senza barcode */}
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'13mm', fontFamily:'Calibri,Arial,sans-serif' }}>Cliente:</td>
            <td colSpan={2} style={{ fontSize:'13pt', fontWeight:'bold', fontStyle:'italic', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle' }}>{d.cliente}</td>
          </tr>
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Fornitore:</td>
            <td colSpan={2} style={{ fontSize:'9pt', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', fontStyle:'italic' }}>{d.fornitore}</td>
          </tr>
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Cod:</td>
            <td colSpan={2} style={{ fontSize:'9pt', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', fontStyle:'italic' }}>{d.codice}</td>
          </tr>
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Descrizione:</td>
            <td colSpan={2} style={{ fontSize:'7.5pt', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', fontStyle:'italic' }}>{d.descrizione}</td>
          </tr>
          {/* Riga Ordine nr — da qui parte la colonna EAN a destra */}
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Ordine nr:</td>
            <td style={{ fontSize:'9pt', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', fontStyle:'italic', borderRight:`1px solid ${BLUE}` }}>{d.ordineNr}</td>
            <td rowSpan={4} style={{ verticalAlign:'top', padding:'1mm' }}>
              <div style={{ fontSize:'7pt', fontStyle:'italic', marginBottom:'1mm', fontFamily:'Calibri,Arial,sans-serif' }}>EAN:</div>
              <Barcode value={d.codice||'CODICE'} h={42} />
              <div style={{ fontSize:'6.5pt', fontFamily:'monospace', textAlign:'center', marginTop:'0.5mm' }}>{d.codice}</div>
              <div style={{ fontSize:'5pt', color:'#999', fontFamily:'monospace', textAlign:'center', lineHeight:1.1 }}>
                {d.numScat}/{d.totScat}
                {d.ssccPallet && <><br/>{d.ssccPallet}</>}
              </div>
            </td>
          </tr>
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Data:</td>
            <td style={{ fontSize:'9pt', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', fontStyle:'italic', borderRight:`1px solid ${BLUE}` }}>{d.data}</td>
          </tr>
          <tr style={{ borderBottom:`1px solid ${BLUE}33` }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Lotto:</td>
            <td style={{ fontSize:'9pt', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', fontStyle:'italic', borderRight:`1px solid ${BLUE}` }}>{d.lotto}</td>
          </tr>
          <tr style={{ borderBottom:'2.5px solid #2e7d32' }}>
            <td style={{ fontStyle:'italic', fontSize:'8.5pt', paddingLeft:'3mm', color:'#000', borderRight:`1px solid ${BLUE}55`, verticalAlign:'middle', height:'11mm', fontFamily:'Calibri,Arial,sans-serif' }}>Quantità:</td>
            <td style={{ fontSize:'16pt', fontWeight:'bold', paddingLeft:'2mm', fontFamily:'Calibri,Arial,sans-serif', verticalAlign:'middle', borderRight:`1px solid ${BLUE}` }}>{d.quantita}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// ── Etichetta Pallet (fedele allo screenshot) ───────────────────────────────
interface PalData {
  sscc:string; num:number;
  cliente:string; fornitore:string; codice:string;
  descrizione:string; ordineNr:string; data:string; lotto:string;
  pezziTot:number; numScat:number; pzScat:number;
  dataConsegna?:string; destinazione?:string;
}
function EtPallet({ d }: { d:PalData }) {
  const BLUE = '#1a3c8c';
  const DASH = `2px dashed ${BLUE}`;
  const lbl = (txt: string) => (
    <div style={{ fontSize:'6pt', color:'#666', fontFamily:'Arial,sans-serif', textTransform:'uppercase', letterSpacing:'0.3px', marginBottom:'0.5mm' }}>{txt}</div>
  );
  return (
    <div style={{ width:'150mm', height:'100mm', border:`3px solid ${BLUE}`, boxSizing:'border-box', background:'#fff', pageBreakAfter:'always', flexShrink:0, display:'flex', flexDirection:'column', fontFamily:'Arial,sans-serif', overflow:'hidden' }}>

      {/* Riga 1: Cliente — grande, centrato */}
      <div style={{ borderBottom:`1.5px solid ${BLUE}55`, padding:'1mm 3mm', textAlign:'center', lineHeight:1.1 }}>
        <div style={{ fontSize:'20pt', fontWeight:'bold', letterSpacing:'-0.5px', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{d.cliente}</div>
      </div>

      {/* Corpo principale a due colonne */}
      <div style={{ display:'flex', flex:1, overflow:'hidden' }}>

        {/* Colonna sinistra (85%) */}
        <div style={{ flex:'0 0 85%', display:'flex', flexDirection:'column', borderRight:DASH }}>

          {/* Fornitore */}
          <div style={{ borderBottom:`1px solid ${BLUE}33`, padding:'0.8mm 3mm 0.5mm' }}>
            {lbl('Fornitore')}
            <div style={{ fontSize:'9pt' }}>{d.fornitore}</div>
          </div>

          {/* Codice articolo */}
          <div style={{ borderBottom:`1px solid ${BLUE}33`, padding:'0.5mm 3mm' }}>
            {lbl('Cod. Articolo')}
            <div style={{ fontSize:'15pt', fontWeight:'bold', lineHeight:1.1 }}>{d.codice}</div>
          </div>

          {/* Ordine | Data | Lotto */}
          <div style={{ borderBottom:`1px solid ${BLUE}33`, display:'flex' }}>
            <div style={{ flex:'0 0 28%', padding:'0.5mm 3mm', borderRight:`1px solid ${BLUE}33` }}>
              {lbl('Ordine nr.')}
              <div style={{ fontSize:'10pt' }}>{d.ordineNr}</div>
            </div>
            <div style={{ flex:'0 0 28%', padding:'0.5mm 3mm', borderRight:`1px solid ${BLUE}33` }}>
              {lbl('Data ord.')}
              <div style={{ fontSize:'10pt' }}>{d.data}</div>
            </div>
            <div style={{ flex:1, padding:'0.5mm 3mm' }}>
              {lbl('Lotto')}
              <div style={{ fontSize:'10pt' }}>{d.lotto}</div>
            </div>
          </div>

          {/* Descrizione */}
          <div style={{ borderBottom:`1px solid ${BLUE}33`, padding:'0.5mm 3mm' }}>
            {lbl('Descrizione')}
            <div style={{ fontSize:'12pt', fontWeight:'bold' }}>{d.descrizione}</div>
          </div>

          {/* Q.ta pacco | Pacchi | Tot.Pezzi | Data Consegna */}
          <div style={{ display:'flex', flex:1 }}>
            <div style={{ flex:'0 0 22%', padding:'0.5mm 3mm', borderRight:`1px solid ${BLUE}33` }}>
              {lbl('Q.ta pacco')}
              <div style={{ fontSize:'12pt', fontStyle:'italic' }}>{d.pzScat}</div>
            </div>
            <div style={{ flex:'0 0 22%', padding:'0.5mm 3mm', borderRight:`1px solid ${BLUE}33` }}>
              {lbl('Pacchi')}
              <div style={{ fontSize:'12pt', fontStyle:'italic' }}>{d.numScat}</div>
            </div>
            <div style={{ flex:'0 0 28%', padding:'0.5mm 3mm', borderRight:`1px solid ${BLUE}33` }}>
              {lbl('Tot. pezzi')}
              <div style={{ fontSize:'12pt', fontStyle:'italic' }}>{d.pezziTot.toLocaleString('it-IT')}</div>
            </div>
            <div style={{ flex:1, padding:'0.5mm 3mm' }}>
              {lbl('Data consegna')}
              <div style={{ fontSize:'12pt', fontWeight:'bold', fontStyle:'italic' }}>{d.dataConsegna||''}</div>
            </div>
          </div>
        </div>

        {/* Colonna destra (15%) — Nr. Bancale */}
        <div style={{ flex:'0 0 15%', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'flex-end', padding:'1mm' }}>
          <div style={{ fontSize:'5.5pt', color:'#666', textTransform:'uppercase', marginBottom:'1mm', textAlign:'center' }}>Nr. Bancale</div>
          <div style={{ fontSize:'34pt', fontWeight:'bold', lineHeight:1, color:BLUE }}>{d.num}</div>
        </div>
      </div>

      {/* Riga inferiore: Destinazione | Barcode SSCC | (spazio bancale già sopra) */}
      <div style={{ borderTop:DASH, display:'flex', height:'18mm' }}>
        <div style={{ flex:'0 0 28%', padding:'1mm 2mm', borderRight:DASH }}>
          {lbl('Destinazione merce')}
          <div style={{ fontSize:'7.5pt' }}>{d.destinazione||d.cliente}</div>
        </div>
        <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', padding:'0.5mm', borderRight:DASH }}>
          {lbl('Barcode SSCC')}
          <Barcode value={d.sscc} h={26} />
          <div style={{ fontSize:'5.5pt', fontFamily:'monospace', textAlign:'center', letterSpacing:'0.5px', marginTop:'0.3mm' }}>{fmtSSCC(d.sscc)}</div>
        </div>
        <div style={{ flex:'0 0 15%', display:'flex', alignItems:'center', justifyContent:'center' }}>
        </div>
      </div>
    </div>
  );
}


// ── GS1-128 (con FNC1) ────────────────────────────────────────────────────────
const FNC1 = '\xCF';
// ai con lunghezza variabile → serve FNC1 di separazione se non è l'ultimo
const buildGS1 = (ais: { ai:string; val:string; variable:boolean }[]) =>
  FNC1 + ais.map((a,i)=> a.ai + a.val + (a.variable && i<ais.length-1 ? FNC1 : '')).join('');
const hriGS1 = (ais: { ai:string; val:string }[]) => ais.map(a=>`(${a.ai})${a.val}`).join('');
const loadJsBarcode = () => new Promise<void>((res) => {
  if ((window as any).JsBarcode) { res(); return; }
  const s = document.createElement('script');
  s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jsbarcode/3.11.6/JsBarcode.all.min.js';
  s.onload = () => res(); document.head.appendChild(s);
});
// Barcode vettoriale (SVG) che si adatta alla larghezza del contenitore
function GS1Barcode({ value, heightMm=24 }: { value:string; heightMm?:number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let alive = true;
    loadJsBarcode().then(() => {
      const el = ref.current; if (!alive || !el || !value) return;
      (window as any).JsBarcode(el, value, { format:'CODE128', displayValue:false, width:2, height:100, margin:0, background:'#fff', lineColor:'#000' });
      const w = el.getAttribute('width'), h = el.getAttribute('height');
      if (w && h) { el.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`); }
      el.removeAttribute('width'); el.removeAttribute('height');
      el.setAttribute('preserveAspectRatio','none');
    });
    return () => { alive = false; };
  }, [value]);
  return <svg ref={ref} style={{ width:'100%', height:`${heightMm}mm`, display:'block' }} />;
}

// ── Etichetta La Doria (pallet, 2 barcode GS1-128) ───────────────────────────
interface LaDoriaData {
  sender:string; cliente:string[]; sscc:string; num?:number; paese:string;
  lotto:string; produzione:string; quantita:string;
  materiale:string; descrizione:string;
}
const toYYMMDD = (dmy:string) => {
  const m = dmy.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return '';
  const yy = m[3].length===4 ? m[3].slice(2) : m[3];
  return yy + m[2].padStart(2,'0') + m[1].padStart(2,'0');
};
const parseDMY = (dmy:string) => {
  const m = dmy.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const y = m[3].length===2 ? 2000+parseInt(m[3]) : parseInt(m[3]);
  return { d:parseInt(m[1]), m:parseInt(m[2]), y };
};
// Best before = data di produzione + esattamente 3 anni (29/02 -> 28/02 se l'anno di arrivo non è bisestile)
const addYears3 = (dmy:string) => {
  const p = parseDMY(dmy); if (!p) return '';
  const t = new Date(Date.UTC(p.y+3, p.m-1, p.d));
  const dd = t.getUTCMonth() !== p.m-1 ? new Date(Date.UTC(p.y+3, p.m, 0)) : t;
  return String(dd.getUTCDate()).padStart(2,'0') + '/' + String(dd.getUTCMonth()+1).padStart(2,'0') + '/' + dd.getUTCFullYear();
};
const oggiDMY = () => { const t = new Date(); return String(t.getDate()).padStart(2,'0') + '/' + String(t.getMonth()+1).padStart(2,'0') + '/' + t.getFullYear(); };
const qta6 = (q:string) => String(Math.max(0, parseInt(q)||0)).padStart(6,'0').slice(-6);
function EtLaDoria({ d, a4 }: { d:LaDoriaData; a4?:boolean }) {
  const scadenza = addYears3(d.produzione);
  // Barcode 1: (11) produzione, (15) best before = produzione + 3 anni, (37) quantità a 6 cifre, (91) codice cliente
  const ais1 = [
    { ai:'11', val:toYYMMDD(d.produzione), variable:false },
    { ai:'15', val:toYYMMDD(scadenza), variable:false },
    { ai:'37', val:qta6(d.quantita), variable:true },
    { ai:'91', val:d.materiale, variable:true },
  ];
  const ais2 = [{ ai:'00', val:d.sscc, variable:false }];
  const k: React.CSSProperties = { fontSize:'8pt' };
  const v: React.CSSProperties = { fontSize:'10.5pt', fontWeight:'bold' };
  const label = (
    <div style={{ width:'105mm', ...(a4 ? {} : { height:'148mm', overflow:'hidden' }), boxSizing:'border-box', border:'0.3mm solid #444', background:'#fff', padding:'3mm 3.5mm', display:'flex', flexDirection:'column', color:'#000', fontFamily:'Arial,Helvetica,sans-serif', flexShrink:0 }}>
      <div style={{ display:'flex', justifyContent:'space-between', borderBottom:'0.2mm solid #888', paddingBottom:'1.5mm', marginBottom:'1.5mm', minHeight:'17mm' }}>
        <div><div style={k}>Sender:</div><div style={{ fontSize:'8.5pt', fontWeight:'bold' }}>{d.sender}</div></div>
        <div><div style={k}>Customer:</div><div style={v}>{d.cliente.map((r,i)=><div key={i}>{r}</div>)}</div></div>
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'1.15fr 1fr', gap:'1.2mm 3mm' }}>
        <div><div style={k}>SSCC (00):</div><div style={{ ...v, fontSize:'12pt' }}>{d.sscc}</div>{d.num!==undefined && <div style={{ fontSize:'15pt', fontWeight:'bold', marginTop:'0.8mm' }}>Bancale n. {d.num}</div>}</div>
        <div><div style={k}>Country:</div><div style={{ ...v, fontSize:'12pt' }}>{d.paese}</div></div>
        <div><div style={k}>Batch code:</div><div style={v}>{d.lotto}</div></div>
        <div><div style={k}>Best before (15):</div><div style={v}>{scadenza}</div></div>
        <div><div style={k}>Date of Production (11):</div><div style={v}>{d.produzione}</div></div>
        <div><div style={k}>Quantity (37):</div><div style={v}>{qta6(d.quantita)}</div></div>
        <div style={{ gridColumn:'1 / 3' }}><div style={k}>Customer material number (91):</div><div style={v}>{d.materiale}</div></div>
      </div>
      <div style={{ borderBottom:'0.2mm solid #888', margin:'1.5mm 0 2mm', paddingBottom:'1.5mm' }}>
        <div style={k}>Product description:</div>
        <div style={{ fontSize:'8.5pt', fontWeight:'bold' }}>{d.descrizione}</div>
      </div>
      <div style={{ textAlign:'center' }}>
        <GS1Barcode value={buildGS1(ais1)} heightMm={24} />
        <div style={{ fontSize:'7.5pt', marginTop:'0.8mm' }}>{hriGS1(ais1)}</div>
      </div>
      <div style={{ textAlign:'center', marginTop:'3mm' }}>
        <GS1Barcode value={buildGS1(ais2)} heightMm={24} />
        <div style={{ fontSize:'9pt', marginTop:'0.8mm' }}>{hriGS1(ais2)}</div>
      </div>
    </div>
  );
  // A4 verticale: etichetta ingrandita (x1.81) in alto, come da esempio La Doria
  if (a4) return (
    <div className="ld-page" style={{ width:'210mm', display:'flex', justifyContent:'center', paddingTop:'6mm', pageBreakAfter:'always', breakAfter:'page', flexShrink:0 }}>
      <div style={{ zoom:1.75 }}>{label}</div>
    </div>
  );
  return <div style={{ pageBreakAfter:'always', flexShrink:0 }}>{label}</div>;
}

// ── Tipi ──────────────────────────────────────────────────────────────────────
interface Cfg { id:string;prefisso_gs1:string;digit_estensione:string;contatore:number; }
interface Rec { id:string;sscc:string;numero_bancale:number;cliente?:string|null;lotto?:string|null;descrizione?:string|null;quantita?:number|null;tipo?:string|null;etichetta?:LaDoriaData|null;created_at:string; }

const giornoDi = (iso:string) => new Date(iso).toLocaleDateString('it-IT', { day:'2-digit', month:'2-digit', year:'numeric' });
const dmyDa = (iso:string) => giornoDi(iso);

// ── Pagina ────────────────────────────────────────────────────────────────────
const SSCCLabels = () => {
  const navigate = useNavigate();
  const { isAmministratore } = useAuth();
  const [tab, setTab] = useState<'lavoro'|'sscc'|'ladoria'>('lavoro');
  const [cfg, setCfg] = useState<Cfg|null>(null);
  const [editCfg, setEditCfg] = useState(false);
  const [tmpCfg, setTmpCfg] = useState({ prefisso_gs1:'', digit_estensione:'3' });
  const [storico, setStorico] = useState<Rec[]>([]);
  const [loading, setLoading] = useState(true);
  const [generando, setGenerando] = useState(false);
  const [printQueue, setPrintQueue] = useState<React.ReactNode[]>([]);
  const [singlePrint, setSinglePrint] = useState<React.ReactNode[]>([]);
  // Struttura: { num, sscc, pallet: ReactNode, scatoloni: ReactNode[] }[]
  const [bancaleGroups, setBancaleGroups] = useState<{num:number;sscc:string;pallet:React.ReactNode;scatoloni:React.ReactNode[]}[]>([]);
  const [numBancali, setNumBancali] = useState(1);
  const [giorniAperti, setGiorniAperti] = useState<Record<string,boolean>>({});
  const [ristampa, setRistampa] = useState<{ rec:Rec; form:{ sender:string; clienteTxt:string; paese:string; produzione:string; lotto:string; quantita:string; materiale:string; descrizione:string } }|null>(null);
  const [printLaDoria, setPrintLaDoria] = useState(false);
  const [ld, setLd] = useState({
    sender:'Arti Grafiche Lombardi S.r.l.', cliente:'Pasta Lensi Srl\nVia Don Luigi Sturzo 21/23\nVerolanuova (BS)\n25028 Italy', paese:'Italy',
    lotto:'', produzione:oggiDMY(), quantita:'', materiale:'', descrizione:'', nBancali:'1',
  });
  const ldValido = !!parseDMY(ld.produzione) && !!ld.materiale && parseInt(ld.quantita)>0;

  const [lav, setLav] = useState({
    cliente:'', fornitore:'Arti Grafiche Lombardi', codice:'', descrizione:'',
    ordineNr:'', data:new Date().toLocaleDateString('it-IT'), lotto:'',
    fogli:'', resa:'', pzScat:'', scatBanc:'', dataConsegna:'', destinazione:'',
    produzione:oggiDMY(), paese:'Italy',
  });

  const [overridePzUltimoScat, setOverridePzUltimoScat] = useState('');
  const [overrideScatUltimoBanc, setOverrideScatUltimoBanc] = useState('');

  const f = parseInt(lav.fogli)||0, r = parseInt(lav.resa)||0;
  const ps = parseInt(lav.pzScat)||0, sb = parseInt(lav.scatBanc)||0;
  const calc = calcola(f, r, ps, sb);
  const produzioneValida = !!parseDMY(lav.produzione);

  // Valori effettivi applicando gli override
  const pzUltimoScatEff = overridePzUltimoScat
    ? parseInt(overridePzUltimoScat)
    : (calc?.pezziRimanenti > 0 ? calc.pezziRimanenti : ps);
  const scatUltimoBancEff = overrideScatUltimoBanc
    ? parseInt(overrideScatUltimoBanc)
    : (calc?.bancali[calc.bancali.length-1]?.scatoloni || 0);
  const pezziUltimoBancEff = calc
    ? (scatUltimoBancEff - (calc.pezziRimanenti>0?1:0)) * ps + (calc.pezziRimanenti>0 ? pzUltimoScatEff : 0)
    : 0;

  useEffect(()=>{ loadData(); },[]);
  const loadData = async () => {
    setLoading(true);
    const a = await supabase.from('sscc_config').select('*').limit(1).single();
    if (a.data) setCfg(a.data);
    // Storico completo (a blocchi da 1000 per superare il limite di PostgREST)
    const tutti: Rec[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('sscc_generati')
        .select('id,sscc,numero_bancale,cliente,lotto,descrizione,quantita,tipo,etichetta,created_at')
        .order('created_at',{ascending:false}).order('numero_bancale',{ascending:false})
        .range(from, from + 999);
      if (error || !data) break;
      tutti.push(...(data as Rec[]));
      if (data.length < 1000) break;
    }
    setStorico(tutti);
    // Alla prima apertura mostra aperta la giornata più recente
    setGiorniAperti(prev => (Object.keys(prev).length || !tutti.length) ? prev : { [giornoDi(tutti[0].created_at)]: true });
    setLoading(false);
  };
  const salvaCfg = async () => {
    if (!cfg) return;
    await supabase.from('sscc_config').update({ prefisso_gs1:tmpCfg.prefisso_gs1, digit_estensione:tmpCfg.digit_estensione, updated_at:new Date().toISOString() }).eq('id',cfg.id);
    toast.success('Configurazione salvata'); setEditCfg(false); loadData();
  };

  // Stampa un blocco di etichette: A4 per i bancali La Doria, formato etichetta per gli scatoloni
  const stampaNodi = (nodes: React.ReactNode[], a4: boolean) => new Promise<void>(res => {
    setPrintLaDoria(a4); setSinglePrint(nodes);
    setTimeout(() => { window.print(); res(); }, 500);
  });
  const stampaGruppi = async (groups: { pallet: React.ReactNode; scatoloni: React.ReactNode[] }[]) => {
    await stampaNodi(groups.map(g => g.pallet), true);
    const scat = groups.flatMap(g => g.scatoloni);
    if (scat.length) await stampaNodi(scat, false);
  };

  // ── Ristampa bancale dallo storico ──
  const nodoPalletSemplice = (r:Rec) => (
    <EtPallet key={`r${r.id}`} d={{ sscc:r.sscc, num:r.numero_bancale, cliente:r.cliente||'', fornitore:'', codice:'', descrizione:r.descrizione||'', ordineNr:'', data:dmyDa(r.created_at), lotto:r.lotto||'', pezziTot:r.quantita||0, numScat:0, pzScat:0 }} />
  );
  const ristampaBancale = (r:Rec) => {
    if (r.etichetta) { toast.success(`Ristampa bancale #${r.numero_bancale}`); stampaNodi([<EtLaDoria key={`r${r.id}`} a4 d={r.etichetta} />], true); return; }
    if (r.tipo==='sscc' || (!r.cliente && !r.descrizione && !r.quantita)) { toast.success(`Ristampa bancale #${r.numero_bancale}`); stampaNodi([nodoPalletSemplice(r)], false); return; }
    // Bancale generato prima del salvataggio dei dati completi: chiedo di confermare i campi mancanti
    setRistampa({ rec:r, form:{ sender:'Arti Grafiche Lombardi S.r.l.', clienteTxt:r.cliente||'', paese:'Italy', produzione:dmyDa(r.created_at), lotto:r.lotto||'', quantita:r.quantita?String(r.quantita):'', materiale:'', descrizione:r.descrizione||'' } });
  };
  const confermaRistampa = async () => {
    if (!ristampa) return;
    const { rec, form } = ristampa;
    if (!parseDMY(form.produzione) || !form.materiale.trim() || !(parseInt(form.quantita)>0)) { toast.error('Servono data produzione (gg/mm/aaaa), quantità e codice cliente'); return; }
    const etichetta: LaDoriaData = { sender:form.sender, cliente:form.clienteTxt.split('\n').filter(Boolean), sscc:rec.sscc, num:rec.numero_bancale, paese:form.paese, lotto:form.lotto, produzione:form.produzione, quantita:form.quantita, materiale:form.materiale.trim().toUpperCase(), descrizione:form.descrizione };
    // Salvo i dati: le prossime ristampe di questo bancale saranno dirette
    await supabase.from('sscc_generati').update({ tipo:'ladoria', etichetta }).eq('id', rec.id);
    setRistampa(null);
    loadData();
    toast.success(`Ristampa bancale #${rec.numero_bancale}`);
    stampaNodi([<EtLaDoria key={`r${rec.id}`} a4 d={etichetta} />], true);
  };

  // Storico raggruppato per giornata
  const giorni = (() => {
    const m = new Map<string, Rec[]>();
    for (const r of storico) { const k = giornoDi(r.created_at); if (!m.has(k)) m.set(k, []); m.get(k)!.push(r); }
    return Array.from(m.entries()).map(([giorno, righe]) => ({ giorno, righe: [...righe].sort((a,b)=>a.numero_bancale-b.numero_bancale) }));
  })();
  const storicoCard = (
    <div className="bg-white rounded-xl border shadow-sm p-4">
      <h3 className="font-semibold mb-3 flex items-center gap-2 text-sm"><History className="h-4 w-4"/>Storico bancali <span className="font-normal text-muted-foreground">({storico.length} in {giorni.length} giornate)</span></h3>
      {giorni.length===0 && <div className="text-center py-4 text-gray-400 text-xs">Nessun bancale</div>}
      <div className="space-y-2">
        {giorni.map(({ giorno, righe }) => {
          const aperto = !!giorniAperti[giorno];
          const nums = righe.map(r=>r.numero_bancale);
          return (
            <div key={giorno} className="border rounded-lg overflow-hidden">
              <button type="button" onClick={()=>setGiorniAperti(p=>({ ...p, [giorno]:!aperto }))}
                className="w-full flex items-center gap-2 px-3 py-2 bg-gray-50 hover:bg-gray-100 text-left text-sm">
                {aperto ? <ChevronDown className="h-4 w-4"/> : <ChevronRight className="h-4 w-4"/>}
                <span className="font-semibold">{giorno}</span>
                <span className="text-xs text-muted-foreground">{righe.length} bancal{righe.length===1?'e':'i'} · #{Math.min(...nums)}{righe.length>1?`–#${Math.max(...nums)}`:''}</span>
              </button>
              {aperto && (
                <table className="w-full text-xs">
                  <thead><tr className="bg-white border-b"><th className="px-2 py-1.5 text-left">#</th><th className="px-2 py-1.5 text-left">SSCC</th><th className="px-2 py-1.5 text-left">Cliente</th><th className="px-2 py-1.5 text-left">Lotto</th><th className="px-2 py-1.5 text-right">Pezzi</th><th className="px-2 py-1.5"></th></tr></thead>
                  <tbody>{righe.map(s=>(
                    <tr key={s.id} className="border-b last:border-b-0 hover:bg-gray-50">
                      <td className="px-2 py-1 font-bold text-blue-600">#{s.numero_bancale}</td>
                      <td className="px-2 py-1 font-mono text-[10px]">{s.sscc}</td>
                      <td className="px-2 py-1">{s.cliente||'—'}</td>
                      <td className="px-2 py-1 font-mono">{s.lotto||'—'}</td>
                      <td className="px-2 py-1 text-right">{s.quantita!=null ? s.quantita.toLocaleString('it-IT') : '—'}</td>
                      <td className="px-2 py-1 text-right"><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={()=>ristampaBancale(s)}><Printer className="h-3 w-3 mr-1"/>Ristampa</Button></td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  // Genera lavoro completo
  const generaLavoro = async () => {
    if (!cfg?.prefisso_gs1) { toast.error('Configura il prefisso GS1'); return; }
    if (!lav.cliente||!lav.codice||!calc) { toast.error('Compila tutti i campi'); return; }
    if (!parseDMY(lav.produzione)) { toast.error('Data di produzione non valida (gg/mm/aaaa)'); return; }
    setGenerando(true);
    const labels: React.ReactNode[] = [];
    const records = [];
    let contatore = cfg.contatore;

    const bancaliEffettivi = calc.bancali.map((b, idx) => {
      if (idx === calc.bancali.length - 1 && overrideScatUltimoBanc) {
        const n = parseInt(overrideScatUltimoBanc);
        const pzRim = overridePzUltimoScat ? parseInt(overridePzUltimoScat) : calc.pezziRimanenti;
        const pezziTot = (n - (calc.pezziRimanenti>0?1:0))*ps + (calc.pezziRimanenti>0?pzRim:0);
        return { ...b, scatoloni: n, pezziTotBancale: pezziTot };
      }
      return b;
    });
    for (const banc of bancaliEffettivi) {
      const sscc = generaSSCC(cfg.digit_estensione, cfg.prefisso_gs1, contatore);
      // Etichetta pallet
      labels.push(<EtLaDoria key={`p${banc.n}`} a4 d={{ sender:lav.fornitore, cliente:[lav.cliente, lav.destinazione].filter(Boolean), sscc, num:contatore, paese:lav.paese, lotto:lav.lotto, produzione:lav.produzione, quantita:String(banc.pezziTotBancale), materiale:lav.codice.trim().toUpperCase(), descrizione:lav.descrizione }} />);
      records.push({ sscc, numero_bancale:contatore, cliente:lav.cliente||null, lotto:lav.lotto||null, quantita:banc.pezziTotBancale, descrizione:lav.descrizione||null,
        tipo:'ladoria', etichetta:{ sender:lav.fornitore, cliente:[lav.cliente, lav.destinazione].filter(Boolean), sscc, num:contatore, paese:lav.paese, lotto:lav.lotto, produzione:lav.produzione, quantita:String(banc.pezziTotBancale), materiale:lav.codice.trim().toUpperCase(), descrizione:lav.descrizione } });

      // Etichette scatoloni di questo bancale
      const startGlobal = (banc.n-1)*sb;
      for (let i=0; i<banc.scatoloni; i++) {
        const scatGlobal = startGlobal + i + 1;
        const isUltimoScatolone = scatGlobal === calc.scatoloniTotali;
        const isIncompleto = isUltimoScatolone && calc.pezziRimanenti>0;
        const qtyBase = isIncompleto ? calc.pezziRimanenti : ps;
        const qty = isUltimoScatolone && overridePzUltimoScat ? parseInt(overridePzUltimoScat) : qtyBase;
        labels.push(<EtScat key={`s${banc.n}-${i}`} d={{ cliente:lav.cliente, fornitore:lav.fornitore, codice:lav.codice, descrizione:lav.descrizione, ordineNr:lav.ordineNr, data:lav.data, lotto:lav.lotto, quantita:qty, numScat:scatGlobal, totScat:calc.scatoloniTotali, ssccPallet:sscc }} />);
      }
      contatore++;
    }

    await supabase.from('sscc_generati').insert(records);
    await supabase.from('sscc_config').update({ contatore }).eq('id',cfg.id);
    toast.success(`✅ ${calc.bancaliTotali} pallet + ${calc.scatoloniTotali} scatoloni`);
    // Costruisco i gruppi per stampa separata
    const groups: {num:number;sscc:string;pallet:React.ReactNode;scatoloni:React.ReactNode[]}[] = [];
    let gLabelIdx = 0;
    for (const banc of calc.bancali) {
      groups.push({
        num: contatore - calc.bancaliTotali + banc.n - 1,
        sscc: records[banc.n-1]?.sscc || '',
        pallet: labels[gLabelIdx],
        scatoloni: labels.slice(gLabelIdx+1, gLabelIdx+1+banc.scatoloni),
      });
      gLabelIdx += 1 + banc.scatoloni;
    }
    setBancaleGroups(groups);
    setPrintQueue(labels); setGenerando(false); loadData();
    stampaGruppi(groups);
  };

  // Genera etichette La Doria (1 SSCC per bancale)
  const generaLaDoria = async () => {
    if (!cfg?.prefisso_gs1) { toast.error('Configura il prefisso GS1'); return; }
    if (!ldValido) { toast.error('Compila data di produzione (gg/mm/aaaa), quantità e codice cliente'); return; }
    const n = Math.max(1, Math.min(200, parseInt(ld.nBancali)||1));
    setGenerando(true);
    const labels: React.ReactNode[] = [], records = [];
    for (let i=0;i<n;i++) {
      const num = cfg.contatore + i;
      const sscc = generaSSCC(cfg.digit_estensione, cfg.prefisso_gs1, num);
      labels.push(<EtLaDoria key={`ld${num}`} a4 d={{ ...ld, cliente: ld.cliente.split('\n'), sscc, num }} />);
      records.push({ sscc, numero_bancale:num, cliente:ld.cliente.split('\n')[0]||null, lotto:ld.lotto||null, quantita:parseInt(ld.quantita)||null, descrizione:ld.descrizione||null,
        tipo:'ladoria', etichetta:{ sender:ld.sender, cliente:ld.cliente.split('\n'), sscc, num, paese:ld.paese, lotto:ld.lotto, produzione:ld.produzione, quantita:ld.quantita, materiale:ld.materiale, descrizione:ld.descrizione } });
    }
    await supabase.from('sscc_generati').insert(records);
    await supabase.from('sscc_config').update({ contatore: cfg.contatore + n }).eq('id', cfg.id);
    toast.success(`✅ ${n} etichett${n===1?'a':'e'} La Doria generat${n===1?'a':'e'}`);
    setSinglePrint([]); setPrintQueue(labels); setPrintLaDoria(true); setGenerando(false); loadData();
    setTimeout(()=>window.print(), 700);
  };

  // Genera solo bancali SSCC
  const generaBancali = async (n:number) => {
    if (!cfg?.prefisso_gs1) { toast.error('Configura il prefisso GS1'); return; }
    setGenerando(true);
    const labels:React.ReactNode[] = [], records = [];
    for (let i=0;i<n;i++) {
      const num = cfg.contatore+i;
      const sscc = generaSSCC(cfg.digit_estensione,cfg.prefisso_gs1,num);
      labels.push(<EtPallet key={i} d={{ sscc,num,cliente:'',descrizione:'',ordineNr:'',data:new Date().toLocaleDateString('it-IT'),lotto:'',pezziTot:0,numScat:0 }} />);
      records.push({ sscc, numero_bancale:num, tipo:'sscc' });
    }
    await supabase.from('sscc_generati').insert(records);
    await supabase.from('sscc_config').update({ contatore:cfg.contatore+n }).eq('id',cfg.id);
    toast.success(`✅ ${n} bancal${n===1?'e':'i'} generati`);
    setPrintLaDoria(false); setSinglePrint([]); setPrintQueue(labels); setGenerando(false); loadData();
    setTimeout(()=>window.print(),400);
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center">Caricamento...</div>;

  return (
    <div className="min-h-screen bg-[hsl(210,40%,96%)] print:bg-white">
      <div className="print:hidden">
        <Header title="Etichette SSCC GS1" activeTab="" showUsersButton={false} />
        <div className="mx-auto p-3 sm:p-5 md:px-8">
          <Button variant="outline" size="sm" className="mb-5" onClick={()=>navigate(isAmministratore?'/summary':'/stampa-dashboard')}>
            <Home className="mr-2 h-4 w-4"/>Dashboard
          </Button>

          {/* Tabs */}
          <div className="flex gap-0 mb-6 border-b border-gray-200">
            {[['lavoro','📦 Lavoro Completo'],['sscc','🏷️ Solo Bancali SSCC'],['ladoria','🥫 La Doria (GS1-128)']].map(([id,label])=>(
              <button key={id} onClick={()=>setTab(id as any)} className={`px-6 py-2.5 text-sm font-semibold border-b-2 transition-colors ${tab===id?'border-blue-600 text-blue-600':'border-transparent text-gray-500 hover:text-gray-700'}`}>{label}</button>
            ))}
          </div>

          {/* ── Lavoro Completo ── */}
          {tab==='lavoro' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              <div className="space-y-4">
                {/* Config GS1 */}
                <div className="bg-white rounded-xl border shadow-sm p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex gap-4 text-sm items-center">
                      <Settings className="h-4 w-4 text-gray-500"/>
                      <span className="text-muted-foreground">Prefisso GS1:</span>
                      <span className="font-mono font-bold">{cfg?.prefisso_gs1||<span className="text-orange-500">Da configurare</span>}</span>
                      <span className="text-muted-foreground">Prossimo bancale:</span>
                      <span className="font-mono font-bold text-blue-600">#{cfg?.contatore}</span>
                    </div>
                    <Button variant="outline" size="sm" onClick={()=>{ setTmpCfg({ prefisso_gs1:cfg?.prefisso_gs1||'', digit_estensione:cfg?.digit_estensione||'3' }); setEditCfg(!editCfg); }}>
                      {editCfg?'Chiudi':'Configura GS1'}
                    </Button>
                  </div>
                  {editCfg && (
                    <div className="flex gap-3 mt-3">
                      <div><Label className="text-xs">Prefisso GS1</Label><Input value={tmpCfg.prefisso_gs1} onChange={e=>setTmpCfg(p=>({...p,prefisso_gs1:e.target.value.replace(/\D/g,'')}))} className="font-mono mt-1 w-36"/></div>
                      <div><Label className="text-xs">Digit est.</Label><Input value={tmpCfg.digit_estensione} onChange={e=>setTmpCfg(p=>({...p,digit_estensione:e.target.value.replace(/\D/g,'').slice(0,1)}))} className="font-mono mt-1 w-16"/></div>
                      <div className="flex items-end"><Button size="sm" onClick={salvaCfg}>Salva</Button></div>
                    </div>
                  )}
                </div>

                {/* Dati lavoro */}
                <div className="bg-white rounded-xl border shadow-sm p-5">
                  <h2 className="font-bold text-base mb-4">Dati Lavoro</h2>
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label className="text-xs">Cliente *</Label><Input value={lav.cliente} onChange={e=>setLav(p=>({...p,cliente:e.target.value}))} placeholder="Es. O.erre" className="mt-1"/></div>
                    <div><Label className="text-xs">Fornitore</Label><Input value={lav.fornitore} onChange={e=>setLav(p=>({...p,fornitore:e.target.value}))} className="mt-1"/></div>
                    <div><Label className="text-xs">Codice prodotto *</Label><Input value={lav.codice} onChange={e=>setLav(p=>({...p,codice:e.target.value}))} placeholder="Es. P01108001" className="mt-1 font-mono"/></div>
                    <div><Label className="text-xs">Ordine nr</Label><Input value={lav.ordineNr} onChange={e=>setLav(p=>({...p,ordineNr:e.target.value}))} placeholder="Es. ODA26-1351" className="mt-1 font-mono"/></div>
                    <div className="col-span-2"><Label className="text-xs">Descrizione</Label><Input value={lav.descrizione} onChange={e=>setLav(p=>({...p,descrizione:e.target.value}))} placeholder="Es. SCATOLA IMBALLO UNICO 12/5 GRAFICA BRICOMAN" className="mt-1"/></div>
                    <div><Label className="text-xs">Data</Label><Input value={lav.data} onChange={e=>setLav(p=>({...p,data:e.target.value}))} placeholder="Es. 28/5/26" className="mt-1"/></div>
                    <div><Label className="text-xs">Lotto</Label><Input value={lav.lotto} onChange={e=>setLav(p=>({...p,lotto:e.target.value}))} placeholder="Es. 202612142" className="mt-1 font-mono"/></div>
                    <div><Label className="text-xs">Data consegna</Label><Input value={lav.dataConsegna} onChange={e=>setLav(p=>({...p,dataConsegna:e.target.value}))} placeholder="Es. 15/7" className="mt-1"/></div>
                    <div><Label className="text-xs">Destinazione merce</Label><Input value={lav.destinazione} onChange={e=>setLav(p=>({...p,destinazione:e.target.value}))} placeholder="Es. Magazzino A" className="mt-1"/></div>
                    <div><Label className="text-xs">Data produzione * (gg/mm/aaaa)</Label><Input value={lav.produzione} onChange={e=>setLav(p=>({...p,produzione:e.target.value}))} placeholder="Es. 04/11/2026" className="mt-1"/></div>
                    <div><Label className="text-xs">Paese (Country)</Label><Input value={lav.paese} onChange={e=>setLav(p=>({...p,paese:e.target.value}))} placeholder="Es. Italy" className="mt-1"/></div>
                  </div>
                </div>

                {/* Calcolo bancale */}
                <div className="bg-white rounded-xl border shadow-sm p-5">
                  <h2 className="font-bold text-base mb-4">📐 Calcolo Produzione</h2>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label className="text-xs font-semibold">Fogli fustellati</Label>
                      <Input type="number" value={lav.fogli} onChange={e=>setLav(p=>({...p,fogli:e.target.value}))} placeholder="Es. 2.000" className="mt-1 font-mono text-base font-bold"/>
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Resa (pz/foglio)</Label>
                      <Input type="number" value={lav.resa} onChange={e=>setLav(p=>({...p,resa:e.target.value}))} placeholder="Es. 13" className="mt-1 font-mono text-base font-bold"/>
                    </div>
                    {f>0&&r>0 && <div className="col-span-2 bg-gray-50 rounded-lg px-4 py-2 text-sm"><span className="text-muted-foreground">Pezzi totali = </span><span className="font-bold text-lg">{(f*r).toLocaleString('it-IT')}</span></div>}
                    <div>
                      <Label className="text-xs font-semibold">Pezzi per scatolone</Label>
                      <Input type="number" value={lav.pzScat} onChange={e=>setLav(p=>({...p,pzScat:e.target.value}))} placeholder="Es. 435" className="mt-1 font-mono text-base font-bold"/>
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Scatoloni per bancale</Label>
                      <Input type="number" value={lav.scatBanc} onChange={e=>setLav(p=>({...p,scatBanc:e.target.value}))} placeholder="Es. 30" className="mt-1 font-mono text-base font-bold"/>
                    </div>
                  </div>

                  {/* Riepilogo per bancale */}
                  {calc && (
                    <div className="mt-4 bg-blue-50 border border-blue-200 rounded-xl p-4">
                      <p className="text-sm font-bold text-blue-900 mb-2">📋 Riepilogo completo lavoro</p>
                      <div className="grid grid-cols-3 gap-2 mb-3 text-center">
                        <div className="bg-white rounded-lg p-2 border border-blue-200">
                          <div className="text-2xl font-bold text-blue-700">{calc.pezziTotali.toLocaleString('it-IT')}</div>
                          <div className="text-xs text-muted-foreground">pezzi totali</div>
                        </div>
                        <div className="bg-white rounded-lg p-2 border border-blue-200">
                          <div className="text-2xl font-bold text-blue-700">{calc.scatoloniTotali}</div>
                          <div className="text-xs text-muted-foreground">scatoloni</div>
                        </div>
                        <div className="bg-white rounded-lg p-2 border border-blue-200">
                          <div className="text-2xl font-bold text-blue-700">{calc.bancaliTotali}</div>
                          <div className="text-xs text-muted-foreground">bancali</div>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        {calc.bancali.map((b,idx)=> {
                          const isUltimo = idx===calc.bancali.length-1;
                          return (
                            <div key={b.n} className={`text-xs px-3 py-2 rounded-lg border ${isUltimo&&calc.pezziRimanenti>0?'bg-orange-50 border-orange-300':'bg-white border-blue-200'}`}>
                              {/* Riga principale */}
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-blue-800">Bancale #{cfg?.contatore ? cfg.contatore+b.n-1 : b.n}</span>
                                {isUltimo ? (
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="number"
                                      value={overrideScatUltimoBanc}
                                      onChange={e=>setOverrideScatUltimoBanc(e.target.value)}
                                      placeholder={String(b.scatoloni)}
                                      title="Modifica scatoloni ultimo bancale"
                                      className="w-16 border border-blue-400 rounded px-1.5 py-0.5 text-sm font-mono font-bold text-center bg-yellow-50 focus:outline-none focus:ring-2 focus:ring-blue-400"
                                    />
                                    <span className="text-blue-700">scatoloni</span>
                                  </div>
                                ) : (
                                  <span className="text-blue-700">{b.scatoloni} scatoloni</span>
                                )}
                                <span className="font-semibold text-blue-800">{(isUltimo ? pezziUltimoBancEff : b.pezziTotBancale).toLocaleString('it-IT')} pz</span>
                              </div>
                              {/* Ultima riga: ultimo scatolone editabile */}
                              {isUltimo && (
                                <div className="flex items-center gap-2 mt-1.5 pt-1.5 border-t border-orange-200">
                                  <span className="text-orange-700 font-medium">Ultimo scatolone:</span>
                                  <input
                                    type="number"
                                    value={overridePzUltimoScat}
                                    onChange={e=>setOverridePzUltimoScat(e.target.value)}
                                    placeholder={String(calc.pezziRimanenti>0?calc.pezziRimanenti:ps)}
                                    title="Modifica pezzi ultimo scatolone"
                                    className="w-24 border border-orange-400 rounded px-1.5 py-0.5 text-sm font-mono font-bold text-center bg-yellow-50 focus:outline-none focus:ring-2 focus:ring-orange-400"
                                  />
                                  <span className="text-orange-700">pz</span>
                                  {(overridePzUltimoScat||overrideScatUltimoBanc) && <span className="text-amber-600 text-[10px] font-semibold">✏️ modificato</span>}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Risultati precedente generazione */}
                  {bancaleGroups.length > 0 && (
                    <div className="mt-4 border rounded-xl overflow-hidden">
                      <div className="bg-gray-50 px-4 py-2 flex items-center justify-between border-b">
                        <span className="text-sm font-semibold text-gray-700">📋 Ultimo lavoro generato</span>
                        <Button size="sm" variant="outline" className="text-xs h-7"
                          onClick={()=>stampaGruppi(bancaleGroups)}>
                          🖨️ Stampa tutto
                        </Button>
                      </div>
                      <div className="divide-y">
                        {bancaleGroups.map(g=>(
                          <div key={g.num} className="flex items-center justify-between px-4 py-2.5 hover:bg-gray-50">
                            <div>
                              <span className="font-bold text-sm text-blue-700">Bancale #{g.num}</span>
                              <span className="text-xs text-muted-foreground ml-2 font-mono">{g.sscc}</span>
                            </div>
                            <div className="flex gap-2">
                              <Button size="sm" variant="outline"
                                className="text-xs h-7 border-blue-300 text-blue-700 hover:bg-blue-50"
                                onClick={()=>stampaNodi([g.pallet], true)}>
                                🏷️ Pallet
                              </Button>
                              <Button size="sm" variant="outline"
                                className="text-xs h-7 border-green-300 text-green-700 hover:bg-green-50"
                                onClick={()=>stampaNodi(g.scatoloni, false)}>
                                📦 {g.scatoloni.length} Scatoloni
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <Button className="w-full mt-4 h-12 text-base font-semibold" onClick={generaLavoro} disabled={!cfg?.prefisso_gs1||generando||!calc||!lav.cliente||!lav.codice||!produzioneValida}>
                    <Printer className="mr-2 h-5 w-5"/>
                    {generando?'Generazione...' : calc ? `Genera e Stampa — ${calc.bancaliTotali} pallet + ${calc.scatoloniTotali} scatoloni` : 'Compila i dati per generare'}
                  </Button>
                </div>
              </div>

              {/* Anteprima + storico */}
              <div className="space-y-4">
<div className="flex gap-3 items-start">
                  {/* Anteprima scatolone */}
                  <div className="bg-white rounded-xl border shadow-sm p-3 flex-1">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="font-semibold text-xs">📦 Scatolone</h3>
                      <span className="text-[10px] text-muted-foreground">{(overridePzUltimoScat||overrideScatUltimoBanc)?'✏️ override':''}</span>
                    </div>
                    <div style={{ position:'relative', width:'75mm', height:'50mm', overflow:'hidden', flexShrink:0 }}>
                    <div style={{ transform:'scale(0.50)', transformOrigin:'top left', position:'absolute', top:0, left:0 }}>
                      <EtScat d={{
                        cliente:lav.cliente||'O.erre',
                        fornitore:lav.fornitore,
                        codice:lav.codice||'P01108001',
                        descrizione:lav.descrizione||'SCATOLA IMBALLO UNICO 12/5 GRAFICA BRICOMAN',
                        ordineNr:lav.ordineNr||'ODA26-1351',
                        data:lav.data,
                        lotto:lav.lotto||'202612142',
                        quantita: (overridePzUltimoScat||overrideScatUltimoBanc) ? pzUltimoScatEff : (ps||435),
                        numScat: (overridePzUltimoScat||overrideScatUltimoBanc) ? (calc?.scatoloniTotali||30) : 1,
                        totScat: calc?.scatoloniTotali||30,
                        ssccPallet:cfg?.prefisso_gs1?generaSSCC(cfg.digit_estensione,cfg.prefisso_gs1,cfg.contatore):''
                      }} />
                    </div></div>
                  </div>
                  {/* Anteprima pallet */}
                  <div className="bg-white rounded-xl border shadow-sm p-3 flex-1">
                    <h3 className="font-semibold text-xs mb-2">🏷️ Bancale (La Doria GS1)</h3>
                    <div style={{ position:'relative', width:'55mm', height:'76mm', overflow:'hidden', flexShrink:0 }}>
                    <div style={{ transform:'scale(0.52)', transformOrigin:'top left', position:'absolute', top:0, left:0 }}>
                      <EtLaDoria d={{
                        sender: lav.fornitore||'Arti Grafiche Lombardi',
                        cliente: [lav.cliente||'Cliente', lav.destinazione].filter(Boolean),
                        sscc: cfg?.prefisso_gs1 ? generaSSCC(cfg.digit_estensione,cfg.prefisso_gs1,cfg.contatore) : '000000000000000000',
                        num: cfg?.contatore||1,
                        paese: lav.paese||'Italy',
                        lotto: lav.lotto,
                        produzione: lav.produzione,
                        quantita: String(calc ? (overrideScatUltimoBanc ? pezziUltimoBancEff : calc.bancali[calc.bancali.length-1]?.pezziTotBancale) || 0 : 0),
                        materiale: (lav.codice||'').trim().toUpperCase(),
                        descrizione: lav.descrizione,
                      }} />
                    </div></div>
                  </div>
                </div>
                {storicoCard}
              </div>
            </div>
          )}

          {/* ── La Doria ── */}
          {tab==='ladoria' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border shadow-sm p-5 space-y-3">
                <h2 className="font-bold text-base">Etichetta La Doria — 2 barcode GS1-128</h2>
                <div className="text-xs text-muted-foreground">Barcode 1: (11) produzione, (15) best before (produzione + 3 anni), (37) quantità a 6 cifre, (91) codice cliente. Barcode 2: (00) SSCC. Il progressivo bancale aumenta di 1; l'ultima cifra dell'SSCC è il check digit GS1 (obbligatoria), per questo il numero intero non cambia di 1.</div>
                <div className="grid grid-cols-2 gap-3">
                  <div><Label className="text-xs">Sender</Label><Input value={ld.sender} onChange={e=>setLd(p=>({...p,sender:e.target.value}))} className="mt-1"/></div>
                  <div><Label className="text-xs">Country</Label><Input value={ld.paese} onChange={e=>setLd(p=>({...p,paese:e.target.value}))} className="mt-1"/></div>
                  <div className="col-span-2"><Label className="text-xs">Customer (una riga per riga)</Label><textarea value={ld.cliente} onChange={e=>setLd(p=>({...p,cliente:e.target.value}))} rows={3} className="mt-1 w-full border rounded-md px-3 py-2 text-sm"/></div>
                  <div><Label className="text-xs">Date of Production (11) * gg/mm/aaaa</Label><Input value={ld.produzione} onChange={e=>setLd(p=>({...p,produzione:e.target.value}))} placeholder="Es. 12/03/2014" className="mt-1 font-mono"/></div>
                  <div><Label className="text-xs">Best before (15) — automatico, produzione + 3 anni</Label><Input value={addYears3(ld.produzione)} readOnly className="mt-1 font-mono bg-gray-50"/></div>
                  <div><Label className="text-xs">Batch code (solo testo, non nel barcode)</Label><Input value={ld.lotto} onChange={e=>setLd(p=>({...p,lotto:e.target.value.toUpperCase()}))} placeholder="Facoltativo" className="mt-1 font-mono"/></div>
                  <div><Label className="text-xs">Quantity (37) * — pezzi</Label><Input type="number" value={ld.quantita} onChange={e=>setLd(p=>({...p,quantita:e.target.value}))} placeholder="Es. 2000" className="mt-1 font-mono"/></div>
                  <div><Label className="text-xs">Customer material number (91) * — codice cliente</Label><Input value={ld.materiale} onChange={e=>setLd(p=>({...p,materiale:e.target.value.toUpperCase()}))} placeholder="Codice SAP La Doria" className="mt-1 font-mono"/></div>
                  <div><Label className="text-xs">Numero bancali (1 SSCC ciascuno)</Label><Input type="number" min={1} max={200} value={ld.nBancali} onChange={e=>setLd(p=>({...p,nBancali:e.target.value}))} className="mt-1 font-mono"/></div>
                  <div className="col-span-2"><Label className="text-xs">Product description</Label><Input value={ld.descrizione} onChange={e=>setLd(p=>({...p,descrizione:e.target.value}))} placeholder="Es. SUCCO CONCENTRATO ANANAS STANDARD 60 BX FROZEN" className="mt-1"/></div>
                </div>
                <div className="text-xs text-muted-foreground">Prossimo SSCC: <span className="font-mono font-bold">{cfg?.prefisso_gs1 ? generaSSCC(cfg.digit_estensione,cfg.prefisso_gs1,cfg.contatore) : 'prefisso GS1 non configurato'}</span></div>
                <div className="text-sm font-semibold text-blue-700">Prossimo bancale n. {cfg?.contatore}{(parseInt(ld.nBancali)||1)>1 && cfg ? ` → ${cfg.contatore + (parseInt(ld.nBancali)||1) - 1}` : ''}</div>
                <Button className="w-full h-12 text-base font-semibold" onClick={generaLaDoria} disabled={!cfg?.prefisso_gs1||generando||!ldValido}>
                  <Printer className="mr-2 h-5 w-5"/>{generando?'Generazione...':`Genera e Stampa — ${Math.max(1,parseInt(ld.nBancali)||1)} etichett${(parseInt(ld.nBancali)||1)===1?'a':'e'}`}
                </Button>
              </div>
              <div className="bg-white rounded-xl border shadow-sm p-4">
                <h3 className="font-semibold text-xs mb-2">Anteprima (stampa su foglio A4 verticale)</h3>
                <div style={{ width:'126mm', height:'178mm', border:'1px solid #d1d5db', background:'#fff', boxShadow:'0 1px 4px rgba(0,0,0,.15)', overflow:'hidden', position:'relative' }}>
                  <div style={{ width:'210mm', height:'297mm', transform:'scale(0.6)', transformOrigin:'top left', position:'absolute', top:0, left:0 }}>
                  <EtLaDoria a4 d={{ ...ld, cliente: ld.cliente.split('\n'), num: cfg?.contatore, produzione: ld.produzione||'12/03/2014', quantita: ld.quantita||'2000', materiale: ld.materiale||'1900NW91', descrizione: ld.descrizione||'SUCCO CONCENTRATO ANANAS STANDARD 60 BX FROZEN', sscc: cfg?.prefisso_gs1 ? generaSSCC(cfg.digit_estensione,cfg.prefisso_gs1,cfg.contatore) : '080029201100000007' }} />
                  </div>
                </div>
              </div>
            </div>
          )}
          {tab==='ladoria' && <div className="mt-6">{storicoCard}</div>}

          {/* ── Solo Bancali ── */}
          {tab==='sscc' && (
            <div className="max-w-md space-y-4">
              <div className="bg-white rounded-xl border shadow-sm p-5">
                <h2 className="font-bold mb-4 flex items-center gap-2"><Settings className="h-4 w-4"/>Config GS1</h2>
                {editCfg?(
                  <div className="space-y-3">
                    <div><Label className="text-xs">Prefisso GS1</Label><Input value={tmpCfg.prefisso_gs1} onChange={e=>setTmpCfg(p=>({...p,prefisso_gs1:e.target.value.replace(/\D/g,'')}))} className="font-mono mt-1"/></div>
                    <div><Label className="text-xs">Digit estensione</Label><Input value={tmpCfg.digit_estensione} onChange={e=>setTmpCfg(p=>({...p,digit_estensione:e.target.value.replace(/\D/g,'').slice(0,1)}))} className="font-mono mt-1 w-20"/></div>
                    <div className="flex gap-2"><Button size="sm" onClick={salvaCfg}>Salva</Button><Button size="sm" variant="outline" onClick={()=>setEditCfg(false)}>Annulla</Button></div>
                  </div>
                ):(
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between"><span className="text-muted-foreground">Prefisso:</span><span className="font-mono font-bold">{cfg?.prefisso_gs1||<span className="text-orange-500">Da configurare</span>}</span></div>
                    <div className="flex justify-between"><span className="text-muted-foreground">Prossimo bancale:</span><span className="font-mono font-bold text-blue-600">#{cfg?.contatore}</span></div>
                    <Button variant="outline" size="sm" onClick={()=>{ setTmpCfg({ prefisso_gs1:cfg?.prefisso_gs1||'', digit_estensione:cfg?.digit_estensione||'3' }); setEditCfg(true); }}>Modifica</Button>
                  </div>
                )}
              </div>
              <div className="bg-white rounded-xl border shadow-sm p-5 space-y-3">
                <Button className="w-full h-12 text-base font-semibold" onClick={()=>generaBancali(1)} disabled={!cfg?.prefisso_gs1||generando}>
                  <Printer className="mr-2 h-5 w-5"/>{generando?'...':`Genera Bancale #${cfg?.contatore}`}
                </Button>
                <div className="flex items-center gap-3"><div className="flex-1 h-px bg-gray-200"/><span className="text-xs text-muted-foreground">oppure</span><div className="flex-1 h-px bg-gray-200"/></div>
                <div className="flex gap-2 items-end">
                  <div className="flex-1"><Label className="text-xs">Numero bancali</Label><Input type="number" min={2} max={500} value={numBancali} onChange={e=>setNumBancali(Math.max(2,parseInt(e.target.value)||2))} className="mt-1 font-mono text-center text-xl font-bold"/></div>
                  <Button className="h-10 px-4 bg-amber-600 hover:bg-amber-700 text-white" onClick={()=>generaBancali(numBancali)} disabled={!cfg?.prefisso_gs1||generando}>
                    <Printer className="mr-2 h-4 w-4"/>Genera {numBancali}
                  </Button>
                </div>
              </div>
            </div>
          )}
          {tab==='sscc' && <div className="mt-6 max-w-3xl">{storicoCard}</div>}
        </div>
      </div>

      {/* Ristampa: conferma dati per bancali vecchi */}
      <Dialog open={!!ristampa} onOpenChange={o=>{ if(!o) setRistampa(null); }}>
        <DialogContent className="max-w-lg print:hidden">
          <DialogHeader><DialogTitle>Ristampa bancale #{ristampa?.rec.numero_bancale}</DialogTitle></DialogHeader>
          {ristampa && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">Questo bancale è stato creato prima del salvataggio completo dei dati. L'SSCC resta <span className="font-mono font-bold">{ristampa.rec.sscc}</span>; controlla o completa gli altri campi. Verranno salvati per le prossime ristampe.</p>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-xs">Sender</Label><Input value={ristampa.form.sender} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,sender:e.target.value}}))} className="mt-1"/></div>
                <div><Label className="text-xs">Country</Label><Input value={ristampa.form.paese} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,paese:e.target.value}}))} className="mt-1"/></div>
                <div className="col-span-2"><Label className="text-xs">Customer (una riga per riga)</Label><textarea value={ristampa.form.clienteTxt} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,clienteTxt:e.target.value}}))} rows={3} className="mt-1 w-full border rounded-md px-3 py-2 text-sm"/></div>
                <div><Label className="text-xs">Data produzione * gg/mm/aaaa</Label><Input value={ristampa.form.produzione} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,produzione:e.target.value}}))} className="mt-1 font-mono"/></div>
                <div><Label className="text-xs">Lotto</Label><Input value={ristampa.form.lotto} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,lotto:e.target.value.toUpperCase()}}))} className="mt-1 font-mono"/></div>
                <div><Label className="text-xs">Quantità (pezzi) *</Label><Input type="number" value={ristampa.form.quantita} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,quantita:e.target.value}}))} className="mt-1 font-mono"/></div>
                <div><Label className="text-xs">Codice cliente (91) *</Label><Input value={ristampa.form.materiale} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,materiale:e.target.value.toUpperCase()}}))} className="mt-1 font-mono"/></div>
                <div className="col-span-2"><Label className="text-xs">Descrizione</Label><Input value={ristampa.form.descrizione} onChange={e=>setRistampa(p=>p&&({...p,form:{...p.form,descrizione:e.target.value}}))} className="mt-1"/></div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={()=>setRistampa(null)}>Annulla</Button>
            <Button onClick={confermaRistampa}><Printer className="h-4 w-4 mr-2"/>Stampa</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Stampa */}
      {printLaDoria && <style>{`@page { size: A4 portrait; margin: 0; } @media print { html, body, #root { height:auto !important; min-height:0 !important; margin:0 !important; } .min-h-screen { min-height:0 !important; } [data-sonner-toaster], [data-sonner-toast], section[aria-label] { display:none !important; } .ld-page:last-child { page-break-after:auto !important; break-after:auto !important; } }`}</style>}
      <div className="hidden print:flex print:flex-col">{singlePrint.length > 0 ? singlePrint : printQueue}</div>
      <Toaster />
    </div>
  );
};
export default SSCCLabels;
