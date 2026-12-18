export const staffRole="salon_staff";
export const exec39Enabled=()=>process.env.TOTEM_US_EXEC39_ENABLED==="true";
export function staffPathAllowed(req) {
 const path=String(req.originalUrl||req.url||"").split("?")[0];
 return (req.method==="GET" && (/^\/internal\/exec39\/salons\/[a-z0-9][a-z0-9-]{0,79}\/(bookings|schedule)$/.test(path) ||
         path==="/internal/auth/session/resolve")) ||
        (req.method==="POST" && path==="/internal/auth/logout");
}

import jwt from "jsonwebtoken";
export function isolateExec39Bearer(req,res,next){
 const m=/^Bearer\s+([^\s]+)$/i.exec(String(req.headers?.authorization||""));
 if(m&&jwt.decode(m[1])?.role===staffRole&&(!exec39Enabled()||!staffPathAllowed(req)))
   return res.status(403).set("Cache-Control","no-store").json({ok:false,error:"EXEC39_SCOPE_DENIED"});
 return next();
}
