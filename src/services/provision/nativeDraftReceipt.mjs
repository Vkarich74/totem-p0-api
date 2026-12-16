import {createPrivateKey,sign} from 'node:crypto';
const id=v=>Number.isSafeInteger(v)&&v>0;
export function signNativeDraftReceipt(draft, key) {
 const fields=['source_key','partner_id','lead_id','witness_id','source_hash','revision',
  'request_id','cabinet_id','status','login_enabled','url','observed_ms'];
 if(!draft||Object.keys(draft).length!==fields.length||!fields.every(n=>Object.hasOwn(draft,n))||
    ![draft.partner_id,draft.lead_id,draft.witness_id,draft.request_id,draft.cabinet_id,draft.observed_ms].every(id)||
    draft.source_key!=='odoo-us-partner-'+draft.partner_id||!['1','2'].includes(draft.revision)||
    typeof draft.source_hash!=='string'||!/^[a-f0-9]{64}$/.test(draft.source_hash)||
    draft.status!=='draft'||draft.login_enabled!==false||typeof draft.url!=='string'||
    !/^https:\/\/app\.totemv\.com\/#\/salon\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.url))
  throw Error('US_NATIVE_DRAFT_RECEIPT_INVALID');
 const priv=typeof key==='string'||Buffer.isBuffer(key)?createPrivateKey(key):key;
 if(priv?.type!=='private'||priv.asymmetricKeyType!=='ed25519')throw Error('US_NATIVE_DRAFT_SIGNER');
 const canonical=JSON.stringify(Object.fromEntries(Object.keys(draft).sort().map(k=>[k,draft[k]])));
 return sign(null,Buffer.from('TOTEM-US-M-NATIVE-PORTAL-V1\0'+canonical),priv).toString('base64url');
}
