// OP ROYAL JARVIS MTF engine v3
// Deterministic OHLC pattern validation. Not proof of institutional activity.
(function () {
  "use strict";
  const body = c => Math.abs(c.close - c.open);
  const fmt = n => Number.isFinite(n) ? n.toFixed(2) : "—";
  // Twelve Data candle timestamps are requested in UTC and commonly omit the Z suffix.
  function candleTimeMs(value) {
    if (typeof value !== "string" || !value) return NaN;
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
      ? value.replace(" ", "T") + "Z" : value;
    return Date.parse(normalized);
  }
  const valid = a => Array.isArray(a) && a.length >= 20 && a.every(c =>
    [c.open,c.high,c.low,c.close].every(Number.isFinite));
  const pivotLow = (a,i) => i>=2 && i<a.length-2 && a[i].low<a[i-1].low && a[i].low<a[i-2].low && a[i].low<a[i+1].low && a[i].low<a[i+2].low;
  const pivotHigh = (a,i) => i>=2 && i<a.length-2 && a[i].high>a[i-1].high && a[i].high>a[i-2].high && a[i].high>a[i+1].high && a[i].high>a[i+2].high;
  function findSweep(a) {
    if (!valid(a)) return null;
    let found=null;
    const start=Math.max(45,a.length-35);
    for(let i=start;i<a.length;i++){
      let low=null,high=null;
      for(let p=Math.max(2,i-45);p<i-2;p++){
        if(pivotLow(a,p))low=a[p].low;
        if(pivotHigh(a,p))high=a[p].high;
      }
      if(low!==null && a[i].low<low && a[i].close>low) found={dir:"BUY",extreme:a[i].low,level:low,time:a[i].time,index:i};
      if(high!==null && a[i].high>high && a[i].close<high) found={dir:"SELL",extreme:a[i].high,level:high,time:a[i].time,index:i};
    }
    return found;
  }
  function findMss(a, sweep) {
    if(!valid(a)||!sweep)return null;
    const after=a.map((c,i)=>({c,i})).filter(x=>String(x.c.time)>=String(sweep.time));
    if(after.length<8)return null;
    const first=after[0].i;
    let found=null;
    for(let i=first+2;i<a.length;i++){
      let level=null;
      for(let p=Math.max(first,i-35);p<i-2;p++){
        if(sweep.dir==="BUY"&&pivotHigh(a,p))level=a[p].high;
        if(sweep.dir==="SELL"&&pivotLow(a,p))level=a[p].low;
      }
      if(level===null)continue;
      const c=a[i], broke=sweep.dir==="BUY"?c.close>level:c.close<level;
      if(!broke)continue;
      const sample=a.slice(Math.max(0,i-20),i), avg=sample.reduce((s,x)=>s+body(x),0)/Math.max(1,sample.length);
      const impulse=body(c)>=avg*1.35 && (sweep.dir==="BUY"?c.close>c.open:c.close<c.open);
      if(!impulse)continue;
      let ob=null;
      for(let q=i-1;q>=Math.max(first,i-4);q--){
        if(sweep.dir==="BUY"?a[q].close<a[q].open:a[q].close>a[q].open){ob={low:a[q].low,high:a[q].high};break;}
      }
      const fvg=i>=2&&(sweep.dir==="BUY"?c.low>a[i-2].high:c.high<a[i-2].low);
      const zone=fvg?(sweep.dir==="BUY"?{low:a[i-2].high,high:c.low}:{low:c.high,high:a[i-2].low}):ob;
      if(zone)found={dir:sweep.dir,level,time:c.time,index:i,zone,ob,fvg,extreme:sweep.extreme};
    }
    return found;
  }
  function analyze(ctx) {
    const empty={verdict:"WAIT",direction:null,entry:null,sl:null,tp1:null,tp2:null,tp3:null,rr:null,
      steps:{liquidity:"Waiting for 1D / 4H / 1H sweep",mss:"Waiting for 15M / 5M MSS",displacement:"Waiting for displacement",retest:"Waiting for 1M FVG / OB retest"},
      reason:"Waiting for complete multi-timeframe confirmation.",details:[],mtf:{}};
    const d=ctx||{}, frames=d.frames||{};
    const sweeps=["1day","4h","1h"].map(tf=>({tf,sweep:findSweep(frames[tf])})).filter(x=>x.sweep);
    if(!sweeps.length)return {...empty,reason:"No recent confirmed liquidity sweep found on 1D, 4H or 1H."};
    const sweep=sweeps.sort((a,b)=>String(b.sweep.time).localeCompare(String(a.sweep.time)))[0].sweep;
    const mssCandidates=["15min","5min"].map(tf=>({tf,mss:findMss(frames[tf],sweep)})).filter(x=>x.mss);
    if(!mssCandidates.length)return {...empty,steps:{...empty.steps,liquidity:sweep.dir+" sweep confirmed · "+sweep.time},reason:"Higher-timeframe sweep found, but no matching 15M / 5M MSS with displacement after it."};
    const chosen=mssCandidates.sort((a,b)=>String(b.mss.time).localeCompare(String(a.mss.time)))[0];
    const mss=chosen.mss, one=frames["1min"];
    if(!valid(one))return {...empty,steps:{...empty.steps,liquidity:sweep.dir+" sweep · "+sweep.time,mss:chosen.tf+" MSS · "+mss.time,displacement:"Confirmed · body ≥ 1.35× average"},reason:"1M entry candles unavailable; no entry can be validated."};
    // A 1M candle is confirmed only after its full one-minute interval has elapsed.
    // Never use an in-progress candle close as an actionable entry.
    const closedOne=one.filter(c=>{
      const t=candleTimeMs(c.time);
      return Number.isFinite(t) && t+60_000<=Date.now();
    });
    if(!closedOne.length)return {...empty,steps:{...empty.steps,liquidity:sweep.dir+" sweep · "+sweep.time,mss:chosen.tf+" MSS · "+mss.time,displacement:"Confirmed · body ≥ 1.35× average"},reason:"No fully closed 1M candle is available yet; waiting for candle close."};
    // Only the newest closed 1M candle may validate an actionable retest.
    // A historical touch must never create a stale entry after price has moved away.
    const latestIndex=closedOne.length-1, latest=closedOne[latestIndex];
    const touches=latest.low<=mss.zone.high&&latest.high>=mss.zone.low;
    const holds=sweep.dir==="BUY"?latest.close>=mss.zone.low:latest.close<=mss.zone.high;
    const retest=String(latest.time)>String(mss.time)&&touches&&holds
      ?{c:latest,index:latestIndex}:null;
    const steps={liquidity:sweep.dir+" sweep · "+sweep.time,mss:chosen.tf+" MSS · "+mss.time,displacement:"Confirmed · body ≥ 1.35× average",retest:retest?"1M "+(mss.fvg&&mss.ob?"FVG / OB":mss.fvg?"FVG":"OB")+" retest · "+retest.c.time:"Waiting for 1M retest"};
    if(!retest)return {...empty,steps,reason:"Sweep, MSS and displacement confirmed. WAIT until price retests the 1M FVG / OB zone."};
    const entry=retest.c.close, dir=sweep.dir, sign=dir==="BUY"?1:-1;
    const nearby=closedOne.slice(Math.max(0,retest.index-12),retest.index+1);
    const local=dir==="BUY"?Math.min(...nearby.map(c=>c.low)):Math.max(...nearby.map(c=>c.high));
    const sl=dir==="BUY"?Math.min(local,sweep.extreme):Math.max(local,sweep.extreme);
    const risk=Math.abs(entry-sl);
    if(!(risk>0))return {...empty,steps,reason:"Invalid 1M structure stop; filtered to WAIT."};
    const pool=[];
    ["1day","4h","1h"].forEach(tf=>(frames[tf]||[]).forEach(c=>pool.push(dir==="BUY"?c.high:c.low)));
    const targets=pool.filter(v=>dir==="BUY"?v>entry:v<entry).sort((a,b)=>dir==="BUY"?a-b:b-a);
    const unique=targets.filter((v,i)=>i===0||Math.abs(v-targets[i-1])>risk*.15);
    const t1=unique[0]??entry+sign*risk, t2=unique[1]??entry+sign*risk*2, t3=unique[2]??entry+sign*risk*3;
    return {verdict:dir,direction:dir,entry,sl,tp1:t1,tp2:t2,tp3:t3,rr:"Liquidity targets (fallback 1R/2R/3R)",
      steps,reason:"1D/4H/1H sweep → 15M/5M MSS + displacement → 1M FVG/OB retest confirmed. OHLC heuristic; verify manually.",
      details:["Sweep direction: "+dir,"MSS timeframe: "+chosen.tf,"Entry zone: "+fmt(mss.zone.low)+" – "+fmt(mss.zone.high),"SL: beyond 1M local structure / sweep extreme","TPs: nearest higher-timeframe candle extremes; fallback to R multiples where unavailable."],
      mtf:{sweep:sweeps.map(x=>x.tf).join(", "),mss:chosen.tf,entry:"1min"}};
  }

  const TF_MS={"1day":86400000,"4h":14400000,"1h":3600000,"30min":1800000,"15min":900000,"5min":300000,"3min":180000};
  function closedCandles(a,tf,now=Date.now()){
    return (a||[]).filter(c=>{const t=candleTimeMs(c.time);return Number.isFinite(t)&&t+TF_MS[tf]<=now;});
  }
  function aggregateThreeMinute(one){
    const sorted=(one||[]).slice().sort((a,b)=>candleTimeMs(a.time)-candleTimeMs(b.time));
    const groups=new Map();
    for(const c of sorted){
      const t=candleTimeMs(c.time);if(!Number.isFinite(t))continue;
      const bucket=Math.floor(t/180000)*180000;
      if(t+60000> Date.now())continue;
      const key=String(bucket);let g=groups.get(key);
      if(!g){g={time:new Date(bucket).toISOString().replace("T"," ").replace(".000Z",""),open:c.open,high:c.high,low:c.low,close:c.close,volume:Number(c.volume)||0,count:1};groups.set(key,g);}
      else{g.high=Math.max(g.high,c.high);g.low=Math.min(g.low,c.low);g.close=c.close;g.volume+=Number(c.volume)||0;g.count++;}
    }
    return Array.from(groups.values()).filter(g=>g.count===3).sort((a,b)=>candleTimeMs(a.time)-candleTimeMs(b.time));
  }
  function aggregateThirtyMinute(fifteen){
    const groups=new Map();
    for(const c of (fifteen||[]).slice().sort((a,b)=>candleTimeMs(a.time)-candleTimeMs(b.time))){
      const t=candleTimeMs(c.time);if(!Number.isFinite(t)||t+900000>Date.now())continue;
      const bucket=Math.floor(t/1800000)*1800000,key=String(bucket);let g=groups.get(key);
      if(!g){g={time:new Date(bucket).toISOString().replace("T"," ").replace(".000Z",""),open:c.open,high:c.high,low:c.low,close:c.close,volume:Number(c.volume)||0,count:1};groups.set(key,g);}
      else{g.high=Math.max(g.high,c.high);g.low=Math.min(g.low,c.low);g.close=c.close;g.volume+=Number(c.volume)||0;g.count++;}
    }
    return Array.from(groups.values()).filter(g=>g.count===2).sort((a,b)=>candleTimeMs(a.time)-candleTimeMs(b.time));
  }
  function scanNotifications(ctx){
    const frames=ctx?.frames||{},events=[],sweepDefs=[["1day","1D"],["4h","4H"],["1h","1H"],["30min","30M"],["15min","15M"]];
    const scanFrames={...frames,"30min":aggregateThirtyMinute(frames["15min"])};
    const sweeps=[];
    for(const [tf,label] of sweepDefs){
      const bars=closedCandles(scanFrames[tf],tf);
      if(!valid(bars))continue;
      const sweep=findSweep(bars);
      if(sweep){
        sweeps.push({tf,label,sweep});
        if(sweep.index===bars.length-1)events.push({key:"SWEEP|"+tf+"|"+sweep.dir+"|"+sweep.time,title:label+" LIQUIDITY SWEEP "+sweep.dir,body:label+" closed candle swept "+(sweep.dir==="BUY"?"sell-side liquidity and closed back above it.":"buy-side liquidity and closed back below it."),kind:"SWEEP",time:sweep.time,tf:label,dir:sweep.dir});
      }
    }
    const three=aggregateThreeMinute(frames["1min"]);
    const ltf=[["3min","3M",three],["5min","5M",closedCandles(frames["5min"],"5min")]];
    for(const [tf,label,bars] of ltf){
      if(!valid(bars))continue;
      for(const item of sweeps){
        const mss=findMss(bars,item.sweep);
        if(mss&&mss.index===bars.length-1){
          events.push({key:"MSS|"+tf+"|"+item.tf+"|"+mss.dir+"|"+mss.time,title:label+" MSS "+mss.dir,body:label+" structure break + displacement after "+item.label+" liquidity sweep.",kind:"MSS",time:mss.time,tf:label,dir:mss.dir,sourceSweep:item.label});
        }
      }
    }
    return events;
  }

  // Continuation setup: established trend, counter-trend liquidity sweep,
  // then a displacement-backed MSS back in the original trend direction.
  function emaLast(values, period) {
    if (values.length < period) return null;
    const k = 2 / (period + 1);
    let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (const n of values.slice(period)) value = n * k + value * (1 - k);
    return value;
  }
  function scanTrendContinuations(ctx) {
    const frames = ctx?.frames || {};
    const defs = [["1day","1D"],["4h","4H"],["1h","1H"],["15min","15M"],["5min","5M"]];
    const events = [];
    for (const [tf, label] of defs) {
      const bars = closedCandles(frames[tf], tf);
      if (!valid(bars) || bars.length < 60) continue;
      const closes = bars.map(c => c.close);
      const e20 = emaLast(closes, 20), e50 = emaLast(closes, 50);
      if (e20 === null || e50 === null) continue;
      const last = closes[closes.length - 1];
      const trend = last < e20 && e20 < e50 ? "BEARISH"
        : last > e20 && e20 > e50 ? "BULLISH" : null;
      if (!trend) continue;

      const from = Math.max(2, bars.length - 50);
      const pivotsHigh = [], pivotsLow = [];
      for (let i = from; i < bars.length - 2; i++) {
        if (pivotHigh(bars, i)) pivotsHigh.push(i);
        if (pivotLow(bars, i)) pivotsLow.push(i);
      }
      let matched = null;
      // The pullback's complete visible internal liquidity set is the pivot
      // highs/lows formed after its base and before the final sweep.
      if (trend === "BEARISH") {
        for (let b = pivotsLow.length - 1; b >= 0 && !matched; b--) {
          const base = pivotsLow[b];
          for (let s = base + 3; s < bars.length - 1; s++) {
            const highs = pivotsHigh.filter(i => i > base && i < s);
            const pullbackLows = pivotsLow.filter(i => i > base && i < s);
            if (!highs.length || !pullbackLows.length) continue;
            const pool = Math.max(...highs.map(i => bars[i].high));
            const protectedLow = Math.max(...pullbackLows.map(i => bars[i].low));
            if (!(bars[s].high > pool && bars[s].close < pool)) continue;
            const avg = bars.slice(Math.max(0, s - 20), s).reduce((sum,c)=>sum+body(c),0) / Math.max(1,Math.min(20,s));
            for (let m = s + 1; m < bars.length; m++) {
              const c = bars[m];
              if (c.close < protectedLow && c.close < c.open && body(c) >= avg * 1.35) {
                if (m === bars.length - 1) matched = {sweep:bars[s], mss:c, pools:highs.length, pool};
                break;
              }
            }
            if (matched) break;
          }
        }
      } else {
        for (let b = pivotsHigh.length - 1; b >= 0 && !matched; b--) {
          const base = pivotsHigh[b];
          for (let s = base + 3; s < bars.length - 1; s++) {
            const lows = pivotsLow.filter(i => i > base && i < s);
            const pullbackHighs = pivotsHigh.filter(i => i > base && i < s);
            if (!lows.length || !pullbackHighs.length) continue;
            const pool = Math.min(...lows.map(i => bars[i].low));
            const protectedHigh = Math.min(...pullbackHighs.map(i => bars[i].high));
            if (!(bars[s].low < pool && bars[s].close > pool)) continue;
            const avg = bars.slice(Math.max(0, s - 20), s).reduce((sum,c)=>sum+body(c),0) / Math.max(1,Math.min(20,s));
            for (let m = s + 1; m < bars.length; m++) {
              const c = bars[m];
              if (c.close > protectedHigh && c.close > c.open && body(c) >= avg * 1.35) {
                if (m === bars.length - 1) matched = {sweep:bars[s], mss:c, pools:lows.length, pool};
                break;
              }
            }
            if (matched) break;
          }
        }
      }
      if (!matched) continue;
      const side = trend === "BEARISH" ? "BEARISH CONTINUATION" : "BULLISH CONTINUATION";
      const poolName = trend === "BEARISH" ? "BUY-SIDE LIQUIDITY (BSL)" : "SELL-SIDE LIQUIDITY (SSL)";
      events.push({
        key: "CONTINUATION|" + tf + "|" + trend + "|" + matched.sweep.time + "|" + matched.mss.time,
        title: label + " " + side + " · PULLBACK LIQUIDITY CLEARED",
        body: trend + " trend aligned. All " + matched.pools + " detected internal pullback pivot pool(s) were cleared through " +
          poolName + " (highest/lowest pool " + fmt(matched.pool) + "), followed by opposite-direction displacement + structure break.",
        kind: "TREND_CONTINUATION", time: matched.mss.time, tf: label,
        dir: trend === "BEARISH" ? "SELL" : "BUY", trend,
        sweepTime: matched.sweep.time, mssTime: matched.mss.time, clearedPools: matched.pools
      });
    }
    return events;
  }
  const root = typeof window !== "undefined" ? window : globalThis;
  root.OPRoyalStrategy={analyze,fmt,findSweep,findMss,scanNotifications,scanTrendContinuations,aggregateThreeMinute,aggregateThirtyMinute,analyzeOrderIntelligence};
})();