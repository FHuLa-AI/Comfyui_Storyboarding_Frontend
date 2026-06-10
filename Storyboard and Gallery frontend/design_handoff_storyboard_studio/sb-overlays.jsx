// sb-overlays.jsx — ShotDetailOverlay + WanSviChainDrawer + EntityDetailOverlay

// ── Inline tool panels (shown inside the overlay's right column) ──────────
function InlineGenerate({shot, onBack, onToast}) {
  return <div className="sov-inline-tool">
    <button className="sov-back-tool" onClick={onBack}><Icon name="back" size={14}/>Tools</button>
    <div className="sov-inline-title" style={{color:'var(--yellow)',display:'flex',alignItems:'center',gap:'.35rem'}}><Icon name="sparkle" size={15}/>Generate</div>
    <div className="sov-inline-entities">
      {[{l:'Style',v:shot.style,i:'palette'},{l:'Char',v:shot.character,i:'person'},{l:'Loc',v:shot.location,i:'pin'},{l:'Pose',v:shot.pose,i:'pose'}].map(x=>(
        <div key={x.l} className="sov-entity-chip"><Icon name={x.i} size={14} style={{color:'var(--muted)'}}/><span className="sov-entity-chip-val">{x.v||'—'}</span></div>
      ))}
    </div>
    <div className="sov-inline-row"><span className="sov-inline-lbl">Seed</span><input className="sov-inline-input" defaultValue="-1" style={{width:80}}/></div>
    <div className="sov-inline-row"><span className="sov-inline-lbl">Steps</span><input className="sov-inline-input" defaultValue="20" style={{width:60}}/><span className="sov-inline-lbl" style={{marginLeft:6}}>CFG</span><input className="sov-inline-input" defaultValue="7.0" style={{width:60}}/></div>
    <button className="action-btn action-btn--primary sov-inline-btn" onClick={()=>onToast('Generating '+shot.label+'…')}><Icon name="sparkle" size={14}/>Generate Image</button>
  </div>;
}

function InlineEdit({shot, onBack, onToast}) {
  const [tab,setTab] = React.useState('instruct');
  const [angle,setAngle] = React.useState('');
  const angles=['Front','Side','High','Low','Dutch','POV','Wide','Close'];
  return <div className="sov-inline-tool">
    <button className="sov-back-tool" onClick={onBack}><Icon name="back" size={14}/>Tools</button>
    <div className="sov-inline-title" style={{color:'var(--orange)',display:'flex',alignItems:'center',gap:'.35rem'}}><Icon name="pencil" size={15}/>Edit Image</div>
    <div className="sov-edit-tabs">
      {[{id:'instruct',l:'Instruct',i:'bubble'},{id:'inpaint',l:'Inpaint',i:'brush'},{id:'camera',l:'Angle',i:'camera'}].map(t=>(
        <button key={t.id} className={`sov-edit-tab ${tab===t.id?'active':''}`} onClick={()=>setTab(t.id)}><Icon name={t.i} size={12}/>{t.l}</button>
      ))}
    </div>
    {tab==='instruct' && <>
      <textarea className="sov-inline-textarea" rows={3} placeholder="Describe the change — e.g. 'make the sky stormy', 'change outfit to red jacket'…"/>
      <button className="action-btn action-btn--orange sov-inline-btn" onClick={()=>onToast('Applying edit…')}><Icon name="pencil" size={14}/>Apply Edit</button>
    </>}
    {tab==='inpaint' && <div className="sov-inpaint-hint">
      <Icon name="brush" size={28} style={{color:'var(--muted)'}}/>
      <div>Inpaint canvas<br/>opens full screen</div>
      <button className="action-btn action-btn--orange sov-inline-btn" onClick={()=>onToast('Opening canvas…')}><Icon name="brush" size={14}/>Open Canvas</button>
    </div>}
    {tab==='camera' && <>
      <div className="sov-angle-grid">
        {angles.map(a=><button key={a} className={`sov-angle-btn ${angle===a?'active':''}`} onClick={()=>setAngle(a)}>{a}</button>)}
      </div>
      <button className="action-btn action-btn--orange sov-inline-btn" style={{marginTop:'auto'}} onClick={()=>onToast('Applying camera angle…')}><Icon name="camera" size={14}/>Apply Angle</button>
    </>}
  </div>;
}

function InlineVideo({shot, onBack, onToast}) {
  const [len,setLen]=React.useState(5);
  const [fps,setFps]=React.useState(16);
  return <div className="sov-inline-tool">
    <button className="sov-back-tool" onClick={onBack}><Icon name="back" size={14}/>Tools</button>
    <div className="sov-inline-title" style={{color:'var(--blue)',display:'flex',alignItems:'center',gap:'.35rem'}}><Icon name="video" size={15}/>Video</div>
    {[{l:'Length',v:len,s:setLen,min:1,max:12,step:.5,u:'s'},{l:'FPS',v:fps,s:setFps,min:8,max:30,step:1,u:'fps'}].map(r=>(
      <div key={r.l} className="sov-slider-row">
        <span className="sov-slider-lbl">{r.l}</span>
        <input type="range" className="vid-slider" min={r.min} max={r.max} step={r.step} value={r.v} onChange={e=>r.s(parseFloat(e.target.value))}/>
        <span className="sov-slider-val">{r.v}{r.u}</span>
      </div>
    ))}
    <button className="action-btn action-btn--blue sov-inline-btn" onClick={()=>onToast('Video queued…')}><Icon name="video" size={14}/>Generate Video</button>
  </div>;
}

function InlineDialogue({shot, onBack, onToast}) {
  const EXPRS=[{l:'happy'},{l:'sad'},{l:'angry'},{l:'surprised'},{l:'thinking'},{l:'embarrassed'},{l:'serious'},{l:'laughing'}];
  const [speaker,setSpeaker]=React.useState(shot.speaker||'');
  const [expr,setExpr]=React.useState(shot.expression||'');
  const [text,setText]=React.useState(shot.dialogue||'');
  return <div className="sov-inline-tool">
    <button className="sov-back-tool" onClick={onBack}><Icon name="back" size={14}/>Tools</button>
    <div className="sov-inline-title" style={{color:'var(--purple)',display:'flex',alignItems:'center',gap:'.35rem'}}><Icon name="bubble" size={15}/>Dialogue</div>
    <input className="sov-inline-input sov-speaker-input" value={speaker} onChange={e=>setSpeaker(e.target.value)} placeholder="Speaker name…" style={{width:'100%',fontFamily:'var(--font-h)',fontSize:'1rem'}}/>
    <div className="sov-expr-grid">
      {EXPRS.map(e=><button key={e.l} className={`sov-expr-btn ${expr===e.l?'active':''}`} onClick={()=>setExpr(e.l)} title={e.l} style={{fontSize:'.65rem',fontWeight:800,width:'auto',padding:'.28rem .5rem',borderRadius:8}}>{e.l.slice(0,3)}</button>)}
    </div>
    <textarea className="sov-inline-textarea" rows={3} value={text} onChange={e=>setText(e.target.value)} placeholder="Dialogue text…"/>
    <button className="action-btn action-btn--purple sov-inline-btn" onClick={()=>onToast('Dialogue saved!')}>Save</button>
  </div>;
}

// ── Shot Detail Overlay ───────────────────────────────────────────────────
function ShotDetailOverlay({ shot, allShots, onClose, onAction, onDelete }) {
  const startIdx = allShots.findIndex(s => s.id === shot.id);
  const [cur, setCur] = React.useState(startIdx >= 0 ? startIdx : 0);
  const [activeTool, setActiveTool] = React.useState(null);
  const curShot = allShots[cur] || shot;

  React.useEffect(() => {
    setActiveTool(null);
  }, [cur]);

  React.useEffect(() => {
    const onKey = e => {
      if (e.key === 'ArrowLeft')  setCur(i => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setCur(i => Math.min(allShots.length - 1, i + 1));
      if (e.key === 'Escape')     onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleTool = (toolId) => {
    if (toolId === 'Delete') { onAction('Delete', curShot); onClose(); return; }
    if (toolId === 'Details') { setActiveTool(null); return; }
    setActiveTool(toolId);
  };

  const TOOL_BTNS = [
    {id:'Generate',label:'Generate Image',icon:'sparkle',cls:'action-btn--primary'},
    {id:'Edit',    label:'Edit Image',    icon:'pencil', cls:'action-btn--orange'},
    {id:'Video',   label:'Make Video',    icon:'video',  cls:'action-btn--blue'},
    {id:'Dialogue',label:'Edit Dialogue', icon:'bubble', cls:'action-btn--purple'},
    {id:'Delete',  label:'Remove Shot',   icon:'trash',  cls:'action-btn--danger'},
  ];

  const rightPanel = () => {
    if (activeTool === 'Generate') return <InlineGenerate shot={curShot} onBack={()=>setActiveTool(null)} onToast={()=>{}}/>;
    if (activeTool === 'Edit')     return <InlineEdit     shot={curShot} onBack={()=>setActiveTool(null)} onToast={()=>{}}/>;
    if (activeTool === 'Video')    return <InlineVideo    shot={curShot} onBack={()=>setActiveTool(null)} onToast={()=>{}}/>;
    if (activeTool === 'Dialogue') return <InlineDialogue shot={curShot} onBack={()=>setActiveTool(null)} onToast={()=>{}}/>;

    // Default: metadata + tool buttons
    return <>
      <div className="sov-chips">
        {curShot.style    &&<span className="chip chip--sty">{curShot.style}</span>}
        {curShot.character&&<span className="chip chip--chr">{curShot.character}</span>}
        {curShot.pose     &&<span className="chip chip--pos">{curShot.pose}</span>}
        {curShot.location &&<span className="chip chip--loc">{curShot.location}</span>}
      </div>
      {curShot.dialogue && (
        <div className="sov-dialogue">
          {curShot.expression&&<span className="sov-expr">{curShot.expression}</span>}
          <strong>{curShot.speaker}:</strong> {curShot.dialogue}
        </div>
      )}
      <div className="sov-tools-divider"/>
      <div className="sov-tool-btns">
        {TOOL_BTNS.map(b=>(
          <button key={b.id} className={`sov-tool-btn ${b.cls}`} onClick={()=>handleTool(b.id)}>
            <span className="sov-tool-emoji"><Icon name={b.icon} size={18}/></span>
            <span>{b.label}</span>
          </button>
        ))}
      </div>
    </>;
  };

  return (
    <div className="shot-overlay" onMouseDown={onClose}>
      <div className="shot-overlay-header" onMouseDown={e=>e.stopPropagation()}>
        <button className="sov-back-btn" onClick={onClose}><Icon name="back" size={14}/>Back</button>
        <div className="sov-title">
          <span className="sov-label">{curShot.label}</span>
          <span className="sov-scene">{curShot.scene?.replace(/_/g,' ')}</span>
        </div>
        <div className="sov-nav">
          <button className="sov-nav-btn" onClick={()=>setCur(i=>Math.max(0,i-1))} disabled={cur===0}><Icon name="prev" size={16}/></button>
          <span className="sov-nav-count">{cur+1} / {allShots.length}</span>
          <button className="sov-nav-btn" onClick={()=>setCur(i=>Math.min(allShots.length-1,i+1))} disabled={cur===allShots.length-1}><Icon name="next" size={16}/></button>
        </div>
        <button className="drawer-close" onClick={onClose} style={{marginLeft:'auto'}}><Icon name="close" size={14}/></button>
      </div>

      <div className="shot-overlay-body" onMouseDown={e=>e.stopPropagation()}>
        {/* Image panel — always visible */}
        <div className="sov-img-panel">
          {curShot.hasImage
            ? <div className="sov-img" style={{background:curShot.grad}}>
                <div className="sov-img-hint">Click image for wheel</div>
              </div>
            : <div className="sov-img-empty">
                <Icon name="image" size={48} style={{marginBottom:'.5rem',color:'var(--muted)'}}/>
                <div style={{fontSize:'.85rem',fontWeight:700,color:'var(--muted)'}}>No image yet</div>
                <button className="action-btn action-btn--primary" style={{marginTop:'1rem'}} onClick={()=>handleTool('Generate')}><Icon name="sparkle" size={14}/>Generate</button>
              </div>}
        </div>

        {/* Right tools panel */}
        <div className="sov-tools-panel">{rightPanel()}</div>
      </div>
    </div>
  );
}

// ── WAN SVI Chain Drawer ──────────────────────────────────────────────────
function WanSviChainDrawer({ selectedShots, onClose, onToast }) {
  const segments = selectedShots.slice(0,-1).map((shot,i)=>({
    from:shot, to:selectedShots[i+1], id:`${shot.id}_${selectedShots[i+1].id}`
  }));
  const [prompts,setPrompts] = React.useState(()=>Object.fromEntries(segments.map(s=>[s.id,''])));
  const [length,setLength] = React.useState(5);
  const [fps,setFps] = React.useState(16);
  const [steps,setSteps] = React.useState(3);
  const [expanded,setExpanded] = React.useState(false);
  const setPrompt=(id,val)=>setPrompts(p=>({...p,[id]:val}));

  return <>
    <div className="drawer-backdrop" onMouseDown={onClose}/>
    <div className="drawer wan-drawer" onMouseDown={e=>e.stopPropagation()}>
      <div className="drawer-handle"><div className="drawer-handle-bar"/></div>
      <div className="drawer-header">
        <div className="drawer-title" style={{color:'var(--blue)',display:'flex',alignItems:'center',gap:'.45rem'}}>
          <Icon name="link" size={17}/>WAN SVI Chain
          <span className="wan-seg-badge">{segments.length} segment{segments.length!==1?'s':''}</span>
        </div>
        <button className="drawer-close" onClick={onClose}><Icon name="close" size={14}/></button>
      </div>
      <div className="wan-body">
        <div className="wan-segments">
          {segments.map((seg,i)=>(
            <div key={seg.id} className="wan-segment">
              <div className="wan-shot-thumb">
                <div style={{width:'100%',height:'100%'}}>
                  {seg.from.hasImage
                    ? <div style={{width:'100%',height:'100%',background:seg.from.grad,borderRadius:8}}/>
                    : <div className="img-placeholder" style={{height:'100%',borderRadius:8}}><Icon name="image" size={20} style={{color:'rgba(90,65,40,.2)'}}/></div>}
                </div>
                <div className="wan-thumb-label">{seg.from.label}</div>
              </div>
              <div className="wan-segment-middle">
                <div className="wan-seg-num">Segment {i+1}</div>
                <textarea className="wan-prompt" value={prompts[seg.id]} onChange={e=>setPrompt(seg.id,e.target.value)}
                  placeholder={`Motion from "${seg.from.label}" → "${seg.to.label}"…\ne.g. "camera slowly pulls back", "character turns away"`}
                  rows={3}/>
              </div>
              <div className="wan-shot-thumb">
                <div style={{width:'100%',height:'100%'}}>
                  {seg.to.hasImage
                    ? <div style={{width:'100%',height:'100%',background:seg.to.grad,borderRadius:8}}/>
                    : <div className="img-placeholder" style={{height:'100%',borderRadius:8}}><Icon name="image" size={20} style={{color:'rgba(90,65,40,.2)'}}/></div>}
                </div>
                <div className="wan-thumb-label">{seg.to.label}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="wan-settings">
          <button className="wan-settings-toggle" onClick={()=>setExpanded(v=>!v)} style={{display:'flex',alignItems:'center',gap:'.4rem'}}>
            <Icon name="gear" size={14}/>Generation Settings
          </button>
          {expanded && <div className="wan-settings-body">
            {[{l:'Length / seg',v:length,s:setLength,min:1,max:15,step:.5,u:'s'},
              {l:'Frame rate',  v:fps,   s:setFps,   min:8, max:30,step:1, u:'fps'},
              {l:'Denoise steps',v:steps,s:setSteps, min:1, max:8, step:1, u:''}].map(r=>(
              <div key={r.l} className="vid-slider-row">
                <span className="vid-slider-label">{r.l}</span>
                <input type="range" className="vid-slider" min={r.min} max={r.max} step={r.step} value={r.v} onChange={e=>r.s(parseFloat(e.target.value))}/>
                <span className="vid-slider-val">{r.v}{r.u}</span>
              </div>
            ))}
          </div>}
        </div>
      </div>
      <div className="drawer-footer">
        <button className="action-btn action-btn--ghost" onClick={onClose}>Cancel</button>
        <button className="action-btn action-btn--blue" onClick={()=>{onToast(`WAN SVI chain queued — ${segments.length} segment${segments.length!==1?'s':''}`);onClose();}}>
          <Icon name="rocket" size={15}/>Generate Chain
        </button>
      </div>
    </div>
  </>;
}

Object.assign(window, { ShotDetailOverlay, WanSviChainDrawer });

// ── Entity Detail Overlay ────────────────────────────────────────────────

const ENTITY_TYPE_META = {
  styles:     { label:'Styles',     icon:'palette', color:'var(--purple)', loraType:'image' },
  characters: { label:'Characters', icon:'person',  color:'var(--blue)',   loraType:'image' },
  locations:  { label:'Locations',  icon:'pin',     color:'var(--yellow)', loraType:'image' },
  actions:    { label:'Poses',      icon:'pose',    color:'var(--green)',  loraType:'wan'   },
};

// Rich demo images with steps, edits, videos
const DEMO_IMGS = {
  st1: [
    { id:'i1', grad:'linear-gradient(150deg,#2a1a3e,#7a3870)', steps:{ s2:'linear-gradient(150deg,#3a2a4e,#8a4880)', s3:'linear-gradient(150deg,#4a3a5e,#9a5890)' }, edits:[{type:'instruct',prompt:'make lighting more dramatic',grad:'linear-gradient(150deg,#1a0a2e,#5a1850)'},{type:'inpaint',prompt:'change background to night',grad:'linear-gradient(150deg,#0a0a1e,#2a0a3e)'}], videos:[{prompt:'slow zoom in',grad:'linear-gradient(150deg,#2a1a3e,#7a3870)'}] },
    { id:'i2', grad:'linear-gradient(150deg,#1a2e40,#3a6878)', steps:{ s2:'linear-gradient(150deg,#2a3e50,#4a7888)' }, edits:[], videos:[] },
    { id:'i3', grad:'linear-gradient(150deg,#3e2800,#9e6820)', steps:{ s2:'linear-gradient(150deg,#4e3810,#ae7830)', s3:'linear-gradient(150deg,#5e4820,#be8840)' }, edits:[{type:'camera',prompt:'high angle shot',grad:'linear-gradient(150deg,#2e1800,#7e5810)'}], videos:[{prompt:'camera pan left',grad:'linear-gradient(150deg,#3e2800,#9e6820)'},{prompt:'slow dolly',grad:'linear-gradient(150deg,#4e3810,#ae7830)'}] },
  ],
  ch1: [
    { id:'i4', grad:'linear-gradient(150deg,#2a1a3e,#4a2260)', steps:{ s2:'linear-gradient(150deg,#3a2a4e,#5a3270)', s3:'linear-gradient(150deg,#4a3a5e,#6a4280)' }, edits:[{type:'instruct',prompt:'add tears to eyes',grad:'linear-gradient(150deg,#2a1a4e,#4a2270)'}], videos:[] },
    { id:'i5', grad:'linear-gradient(150deg,#1a2e40,#2a4a66)', steps:{}, edits:[], videos:[{prompt:'character blinks',grad:'linear-gradient(150deg,#1a2e40,#2a4a66)'}] },
  ],
  ch2: [
    { id:'i6', grad:'linear-gradient(150deg,#3e2000,#7e5020)', steps:{ s2:'linear-gradient(150deg,#4e3010,#8e6030)' }, edits:[], videos:[] },
  ],
  lo1: [
    { id:'i7', grad:'linear-gradient(150deg,#2a2000,#5a4800)', steps:{ s2:'linear-gradient(150deg,#3a3010,#6a5810)', s3:'linear-gradient(150deg,#4a4020,#7a6820)' }, edits:[{type:'instruct',prompt:'add afternoon sun rays',grad:'linear-gradient(150deg,#4a3800,#8a6400)'}], videos:[] },
    { id:'i8', grad:'linear-gradient(150deg,#1a2a1a,#3a5a2a)', steps:{}, edits:[], videos:[] },
    { id:'i9', grad:'linear-gradient(150deg,#1a1a3e,#2a2a6e)', steps:{ s2:'linear-gradient(150deg,#2a2a4e,#3a3a7e)' }, edits:[], videos:[{prompt:'camera slowly pans classroom',grad:'linear-gradient(150deg,#1a1a3e,#2a2a6e)'}] },
  ],
  ac1:[{ id:'i10', grad:'linear-gradient(150deg,#2a1a3e,#4a2260)', steps:{ s2:'linear-gradient(150deg,#3a2a4e,#5a3270)' }, edits:[], videos:[] }],
};
const EMPTY_IMGS = [];

const ENTITY_RICH = {
  st1:{ prompt:'masterpiece, best quality, anime style, vibrant colors, detailed shading, cel-shaded', loras:[{name:'anime_v4',weight:'0.8'},{name:'vibrant_colors',weight:'0.6'}] },
  st2:{ prompt:'painterly style, oil painting, loose brushstrokes, textured canvas, artistic', loras:[{name:'painterly_lora',weight:'0.75'}] },
  st3:{ prompt:'flat design, minimal, clean lines, solid colors, vector art style', loras:[] },
  ch1:{ prompt:'yuki, female student, dark hair, school uniform, blue ribbon, gentle expression', loras:[{name:'yuki_v3',weight:'1.0'},{name:'school_uniform',weight:'0.5'}] },
  ch2:{ prompt:'hana, female student, brown hair, school uniform, cheerful, energetic', loras:[{name:'hana_v2',weight:'0.9'}] },
  ch3:{ prompt:'sensei, male teacher, glasses, formal suit, calm demeanor, mid-40s', loras:[{name:'teacher_style',weight:'0.6'}] },
  lo1:{ prompt:'high school classroom, wooden desks, blackboard, afternoon sunlight, windows', loras:[{name:'classroom_bg',weight:'0.7'}] },
  lo2:{ prompt:'school rooftop, city skyline, sunset, safety fence, dramatic sky', loras:[{name:'rooftop_bg',weight:'0.65'}] },
  lo3:{ prompt:'city park, cherry blossoms, bench, stone path, dappled sunlight, peaceful', loras:[] },
  ac1:{ prompt:'standing, neutral pose, facing forward, arms at sides, full body', loras:[] },
  ac2:{ prompt:'sitting on chair, leaning forward slightly, hands on desk, attentive', loras:[{name:'sitting_pose',weight:'0.4'}] },
  ac3:{ prompt:'close-up portrait, face centered, slight head tilt, focused expression', loras:[] },
};

// ── LoRA row ───────────────────────────────────────────────────────────────
function LoraRow({ lora, idx, onChange, onRemove }) {
  return (
    <div className="ed-lora-row">
      <input className="ed-lora-input ed-lora-name" value={lora.name} onChange={e=>onChange(idx,'name',e.target.value)} placeholder="lora_name.safetensors"/>
      <input className="ed-lora-input ed-lora-weight" value={lora.weight} type="number" min="0" max="2" step="0.05" onChange={e=>onChange(idx,'weight',e.target.value)}/>
      <button className="ed-lora-del" onClick={()=>onRemove(idx)}><Icon name="close" size={10}/></button>
    </div>
  );
}

// ── Image detail view (steps + edits + videos) ────────────────────────────
function ImageDetailView({ img, onBack, onToast }) {
  const [activeStep, setActiveStep] = React.useState('s1');
  const steps = { s1: img.grad, s2: img.steps?.s2, s3: img.steps?.s3 };
  const curGrad = steps[activeStep] || img.grad;

  return (
    <div className="imgd-wrap">
      <button className="sov-back-tool imgd-back" onClick={onBack}><Icon name="back" size={14}/>Gallery</button>

      {/* Main image */}
      <div className="imgd-main" style={{ background: curGrad }}>
        <div className="imgd-step-badge">
          {activeStep === 's1' ? 'Original' : activeStep === 's2' ? 'Refined' : 'Upscaled'}
        </div>
      </div>

      {/* Step switcher */}
      <div className="imgd-section-label">Versions</div>
      <div className="imgd-steps">
        {[{id:'s1',label:'S1 Original'},{id:'s2',label:'S2 Refined'},{id:'s3',label:'S3 Upscaled'}].map(s => {
          const has = s.id === 's1' || !!steps[s.id];
          return (
            <button key={s.id} className={`imgd-step-btn ${activeStep===s.id?'active':''} ${!has?'missing':''}`}
              onClick={()=>has&&setActiveStep(s.id)}>
              {s.label}
              {!has && <span className="imgd-step-missing">+</span>}
              {has && s.id!=='s1' && <span className="imgd-step-check"><Icon name="check" size={10}/></span>}
            </button>
          );
        })}
        <button className="imgd-step-btn imgd-refine-btn"
          onClick={()=>onToast('Refining image…')}>
          {steps.s2 ? 'Re-refine' : 'Refine →S2'}
        </button>
      </div>

      {/* Edits */}
      {img.edits?.length > 0 && <>
        <div className="imgd-section-label">Edits ({img.edits.length})</div>
        <div className="imgd-thumbs">
          {img.edits.map((e,i)=>(
            <div key={i} className="imgd-thumb" style={{background:e.grad}} title={e.prompt}>
              <span className="imgd-thumb-type" style={{display:'flex',alignItems:'center',justifyContent:'center'}}><Icon name={e.type==='instruct'?'pencil':e.type==='inpaint'?'brush':'camera'} size={10}/></span>
            </div>
          ))}
          <button className="imgd-thumb imgd-thumb-add" onClick={()=>onToast('Opening edit tools…')} style={{display:'flex',alignItems:'center',justifyContent:'center'}}><Icon name="plus" size={16}/></button>
        </div>
      </>}
      {(!img.edits || img.edits.length===0) && <>
        <div className="imgd-section-label">Edits</div>
        <button className="imgd-add-row" onClick={()=>onToast('Opening edit tools…')} style={{display:'flex',alignItems:'center',gap:'.4rem'}}><Icon name="pencil" size={13}/>Add Edit</button>
      </>}

      {/* Videos */}
      {img.videos?.length > 0 && <>
        <div className="imgd-section-label">Videos ({img.videos.length})</div>
        <div className="imgd-thumbs">
          {img.videos.map((v,i)=>(
            <div key={i} className="imgd-thumb imgd-thumb-video" style={{background:v.grad}} title={v.prompt}>
              <span className="imgd-thumb-type" style={{display:'flex',alignItems:'center',justifyContent:'center'}}><Icon name="video" size={9}/></span>
            </div>
          ))}
          <button className="imgd-thumb imgd-thumb-add" onClick={()=>onToast('Opening video tools…')} style={{display:'flex',alignItems:'center',justifyContent:'center'}}><Icon name="plus" size={16}/></button>
        </div>
      </>}
      {(!img.videos || img.videos.length===0) && <>
        <div className="imgd-section-label">Videos</div>
        <button className="imgd-add-row" onClick={()=>onToast('Opening video tools…')} style={{display:'flex',alignItems:'center',gap:'.4rem'}}><Icon name="video" size={13}/>Generate Video</button>
      </>}
    </div>
  );
}

// ── A-Pose panel ──────────────────────────────────────────────────────────
function APosePanel({ entity, onToast }) {
  const [prompt, setPrompt] = React.useState('Convert this character into a neutral A-pose standing position, arms slightly away from body, facing forward, plain white background, full body, character reference sheet style');
  const [generated, setGenerated] = React.useState(false);
  return (
    <div className="ed-mode-panel">
      <div className="ed-mode-title" style={{display:'flex',alignItems:'center',gap:'.4rem'}}><Icon name="pose" size={18}/>A-Pose Generator</div>
      <div className="ed-mode-sub">Generate a standard A-pose reference for <strong>{entity.tag}</strong> — used as input for the WAN SVI workflow.</div>
      <div className="apose-source">
        <div className="apose-source-thumb">
          {(DEMO_IMGS[entity.id]||[])[0]
            ? <div style={{width:'100%',height:'100%',background:(DEMO_IMGS[entity.id]||[])[0]?.grad,borderRadius:8}}/>
            : <div className="img-placeholder" style={{height:'100%',borderRadius:8}}><Icon name="image" size={22} style={{color:'rgba(90,65,40,.2)'}}/></div>}
          <div className="apose-source-label">Source</div>
        </div>
        <div className="apose-arrow" style={{display:'flex',alignItems:'center'}}><Icon name="next" size={20} style={{color:'var(--muted)'}}/></div>
        <div className="apose-source-thumb">
          {generated
            ? <div style={{width:'100%',height:'100%',background:'linear-gradient(135deg,#e8e0d4,#f0e8dc)',borderRadius:8,display:'flex',alignItems:'center',justifyContent:'center'}}><Icon name="pose" size={32} style={{color:'rgba(90,65,40,.3)'}}/></div>
            : <div className="img-placeholder" style={{height:'100%',borderRadius:8,border:'2px dashed var(--border)'}}><Icon name="image" size={22} style={{color:'rgba(90,65,40,.15)'}}/></div>}
          <div className="apose-source-label">A-Pose</div>
        </div>
      </div>
      <div className="ed-field">
        <label>A-Pose Prompt</label>
        <textarea className="ed-textarea" value={prompt} onChange={e=>setPrompt(e.target.value)} rows={4}/>
      </div>
      <div style={{display:'flex',gap:'.5rem',marginTop:'auto'}}>
        <button className="action-btn action-btn--primary" style={{flex:1,justifyContent:'center'}}
          onClick={()=>{setGenerated(true);onToast('Generating A-pose…');}}>
          <Icon name="pose" size={15}/>Generate A-Pose
        </button>
        {generated&&<button className="action-btn action-btn--ghost" onClick={()=>onToast('A-pose saved!')}>Save</button>}
      </div>
    </div>
  );
}

// ── Reference Sheet panel ─────────────────────────────────────────────────
function RefSheetPanel({ entity, onToast }) {
  const views = [{id:'front',label:'Front'},{id:'side',label:'Side'},{id:'back',label:'Back'},{id:'close',label:'Close-up'},{id:'expr',label:'Expressions'},{id:'outfit',label:'Outfit'}];
  const [generated,setGenerated] = React.useState(new Set(['front']));
  return (
    <div className="ed-mode-panel">
      <div className="ed-mode-title" style={{display:'flex',alignItems:'center',gap:'.4rem'}}><Icon name="copy" size={18}/>Reference Sheet</div>
      <div className="ed-mode-sub">Generate multiple views of <strong>{entity.tag}</strong> for consistent character reference.</div>
      <div className="refsheet-grid">
        {views.map(v=>(
          <div key={v.id} className={`refsheet-cell ${generated.has(v.id)?'has-img':''}`}
            onClick={()=>{setGenerated(p=>{const n=new Set(p);n.has(v.id)?n.delete(v.id):n.add(v.id);return n;});}}>
            {generated.has(v.id)
              ? <div style={{width:'100%',height:'100%',background:(DEMO_IMGS[entity.id]||[])[0]?.grad||'linear-gradient(135deg,#2a1a3e,#7a3870)',borderRadius:6}}/>
              : <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:'.2rem',color:'var(--muted)',fontSize:'.7rem',fontWeight:700}}>
                  <Icon name="frame" size={20}/>{v.label}
                </div>}
            <div className="refsheet-label">{v.label}</div>
          </div>
        ))}
      </div>
      <div style={{display:'flex',gap:'.5rem',marginTop:'auto'}}>
        <button className="action-btn action-btn--primary" style={{flex:1,justifyContent:'center'}}
          onClick={()=>{setGenerated(new Set(views.map(v=>v.id)));onToast('Generating all views…');}}>
          <Icon name="sparkle" size={14}/>Generate All
        </button>
        <button className="action-btn action-btn--ghost" onClick={()=>onToast('Exporting sheet…')}><Icon name="export" size={14}/>Export</button>
      </div>
    </div>
  );
}

// ── Training Dataset panel ────────────────────────────────────────────────
function TrainingPanel({ entity, onToast }) {
  const imgs = DEMO_IMGS[entity.id] || [];
  // Flatten all versions (base + steps + edits) into training candidates
  const candidates = imgs.flatMap(img => {
    const items = [{ grad:img.grad, label:'S1', id:img.id+'_s1' }];
    if(img.steps?.s2) items.push({ grad:img.steps.s2, label:'S2', id:img.id+'_s2' });
    if(img.steps?.s3) items.push({ grad:img.steps.s3, label:'S3', id:img.id+'_s3' });
    img.edits?.forEach((e,i)=>items.push({ grad:e.grad, label:e.type.slice(0,3).toUpperCase(), id:img.id+'_e'+i }));
    return items;
  });
  const [selected, setSelected] = React.useState(new Set(candidates.map(c=>c.id)));
  const toggle = id => setSelected(p=>{ const n=new Set(p); n.has(id)?n.delete(id):n.add(id); return n; });

  return (
    <div className="ed-mode-panel">
      <div className="ed-mode-title" style={{display:'flex',alignItems:'center',gap:'.4rem'}}><Icon name="mortar" size={18}/>Training Dataset</div>
      <div className="training-header">
        <span className="ed-mode-sub" style={{margin:0}}>{selected.size} / {candidates.length} selected</span>
        <div style={{display:'flex',gap:'.35rem'}}>
          <button className="ed-add-btn" onClick={()=>setSelected(new Set(candidates.map(c=>c.id)))}>All</button>
          <button className="ed-add-btn" style={{color:'var(--red)',borderColor:'rgba(190,60,40,.25)',background:'rgba(190,60,40,.08)'}} onClick={()=>setSelected(new Set())}>None</button>
        </div>
      </div>
      {candidates.length===0
        ? <div className="ed-empty-loras" style={{flex:1,display:'flex',alignItems:'center',justifyContent:'center'}}>
            No images yet — generate some images first
          </div>
        : <div className="training-grid">
            {candidates.map(c=>(
              <div key={c.id} className={`training-thumb ${selected.has(c.id)?'selected':''}`}
                onClick={()=>toggle(c.id)} style={{background:c.grad}}>
                <div className="training-thumb-check">{selected.has(c.id) ? <Icon name="check" size={10}/> : ''}</div>
                <div className="training-thumb-label">{c.label}</div>
              </div>
            ))}
          </div>}
      <div style={{display:'flex',gap:'.5rem',marginTop:'auto'}}>
        <button className="action-btn action-btn--primary" style={{flex:1,justifyContent:'center'}}
          onClick={()=>onToast(`Preparing ${selected.size} images for training…`)}>
          <Icon name="mortar" size={14}/>Prepare Dataset
        </button>
        <button className="action-btn action-btn--ghost" onClick={()=>onToast('Exporting captions…')}><Icon name="copy" size={14}/>Captions</button>
      </div>
    </div>
  );
}

// ── Main Entity Detail Overlay ────────────────────────────────────────────
function EntityDetailOverlay({ entity, entityType, allEntities, onClose, onToast }) {
  const startIdx = allEntities.findIndex(e => e.id === entity.id);
  const [cur,    setCur]    = React.useState(startIdx >= 0 ? startIdx : 0);
  const [mode,   setMode]   = React.useState('gallery'); // gallery | apose | refsheet | training
  const [selImg, setSelImg] = React.useState(null);      // index into gallery or null

  const curEnt  = allEntities[cur] || entity;
  const rich    = ENTITY_RICH[curEnt.id] || { prompt:'', loras:[] };
  const gallery = DEMO_IMGS[curEnt.id]   || [];
  const meta    = ENTITY_TYPE_META[entityType] || {};

  const [name,   setName]   = React.useState(curEnt.name || curEnt.tag);
  const [tag,    setTag]    = React.useState(curEnt.tag || '');
  const [prompt, setPrompt] = React.useState(rich.prompt);
  const [loras,  setLoras]  = React.useState(rich.loras.map(l=>({...l})));

  React.useEffect(()=>{
    const r=ENTITY_RICH[curEnt.id]||{prompt:'',loras:[]};
    setName(curEnt.name||curEnt.tag); setTag(curEnt.tag||'');
    setPrompt(r.prompt); setLoras(r.loras.map(l=>({...l})));
    setSelImg(null); setMode('gallery');
  },[cur]);

  React.useEffect(()=>{
    const onKey=e=>{
      if(e.key==='ArrowLeft'&&selImg===null&&mode==='gallery') setCur(i=>Math.max(0,i-1));
      if(e.key==='ArrowRight'&&selImg===null&&mode==='gallery') setCur(i=>Math.min(allEntities.length-1,i+1));
      if(e.key==='Escape') selImg!==null?setSelImg(null):onClose();
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[selImg,mode]);

  const loraChange=(i,k,v)=>setLoras(ls=>ls.map((l,j)=>j===i?{...l,[k]:v}:l));
  const loraRemove=i=>setLoras(ls=>ls.filter((_,j)=>j!==i));
  const loraAdd=()=>setLoras(ls=>[...ls,{name:'',weight:'0.8'}]);

  const MODES=[
    {id:'gallery',  label:'Gallery',  icon:'layers'},
    {id:'apose',    label:'A-Pose',   icon:'pose'},
    {id:'refsheet', label:'Ref Sheet',icon:'copy'},
    {id:'training', label:'Training', icon:'mortar'},
  ];

  const galleryContent = ()=>{
    if(mode==='apose')    return <APosePanel    entity={curEnt} onToast={onToast}/>;
    if(mode==='refsheet') return <RefSheetPanel entity={curEnt} onToast={onToast}/>;
    if(mode==='training') return <TrainingPanel entity={curEnt} onToast={onToast}/>;
    if(selImg!==null&&gallery[selImg]) return <ImageDetailView img={gallery[selImg]} onBack={()=>setSelImg(null)} onToast={onToast}/>;
    // Default gallery grid
    return (
      <div className="entity-gallery-grid-wrap">
        {gallery.length===0
          ? <div className="entity-gallery-empty">
              <Icon name="image" size={40} style={{color:'var(--muted)'}}/>
              <div>No images yet</div>
              <button className="action-btn action-btn--primary" style={{marginTop:'.6rem'}} onClick={()=>onToast('Quick generating…')}><Icon name="sparkle" size={14}/>Quick Generate</button>
            </div>
          : <>
              <div className="entity-gallery-grid">
                {gallery.map((img,i)=>(
                  <div key={img.id} className="entity-thumb" style={{background:img.grad}} onClick={()=>setSelImg(i)}>
                    <span className="entity-thumb-step">S{img.steps?.s3?3:img.steps?.s2?2:1}</span>
                    {img.edits?.length>0&&<span className="entity-thumb-edits"><Icon name="pencil" size={8}/>{img.edits.length}</span>}
                    {img.videos?.length>0&&<span className="entity-thumb-videos"><Icon name="video" size={8}/>{img.videos.length}</span>}
                  </div>
                ))}
              </div>
              <div className="entity-gallery-footer">
                <button className="action-btn action-btn--primary" style={{fontSize:'.75rem',padding:'.38rem .9rem'}} onClick={()=>onToast('Generating…')}><Icon name="sparkle" size={14}/>Quick Generate</button>
              </div>
            </>}
      </div>
    );
  };

  return (
    <div className="shot-overlay" onMouseDown={onClose}>
      <div className="shot-overlay-header" onMouseDown={e=>e.stopPropagation()}>
        <button className="sov-back-btn" onClick={onClose}><Icon name="back" size={14}/>Library</button>
        <span className="entity-type-badge" style={{background:`color-mix(in oklch,${meta.color} 14%,transparent)`,color:meta.color,borderColor:`color-mix(in oklch,${meta.color} 28%,transparent)`,display:'inline-flex',alignItems:'center',gap:'.3rem'}}>
          {meta.icon && <Icon name={meta.icon} size={13}/>}{meta.label}
        </span>
        <div className="sov-title">
          <span className="sov-label">{name||curEnt.tag}</span>
          <span className="sov-scene">tag: {tag}</span>
        </div>
        <div className="sov-nav">
          <button className="sov-nav-btn" onClick={()=>setCur(i=>Math.max(0,i-1))} disabled={cur===0}><Icon name="prev" size={16}/></button>
          <span className="sov-nav-count">{cur+1} / {allEntities.length}</span>
          <button className="sov-nav-btn" onClick={()=>setCur(i=>Math.min(allEntities.length-1,i+1))} disabled={cur===allEntities.length-1}><Icon name="next" size={16}/></button>
        </div>
        <button className="drawer-close" onClick={onClose} style={{marginLeft:'auto'}}><Icon name="close" size={14}/></button>
      </div>

      <div className="shot-overlay-body" onMouseDown={e=>e.stopPropagation()}>
        {/* Left: gallery + mode tabs */}
        <div className="entity-gallery-panel">
          <div className="entity-mode-tabs">
            {MODES.map(m=>(
              <button key={m.id} className={`entity-mode-tab ${mode===m.id?'active':''}`}
                onClick={()=>{setMode(m.id);setSelImg(null);}}>
                <Icon name={m.icon} size={13}/><span>{m.label}</span>
              </button>
            ))}
          </div>
          {galleryContent()}
        </div>

        {/* Right: editor */}
        <div className="entity-editor-panel">
          <div className="ed-field">
            <label>Display Name</label>
            <input className="ed-input" value={name} onChange={e=>setName(e.target.value)}/>
          </div>
          <div className="ed-field">
            <label>Wildcard Tag</label>
            <input className="ed-input ed-mono" value={tag} onChange={e=>setTag(e.target.value)}/>
          </div>
          <div className="ed-field ed-field--grow">
            <label>Wildcard Prompt</label>
            <textarea className="ed-textarea" value={prompt} onChange={e=>setPrompt(e.target.value)} rows={6}/>
          </div>
          <div className="ed-section">
            <div className="ed-section-header">
              <span className="ed-section-label" style={{display:'flex',alignItems:'center',gap:'.3rem'}}>{meta.loraType==='wan'?<><Icon name="video" size={12}/>WAN LoRAs</>:<><Icon name="palette" size={12}/>Image LoRAs</>}</span>
              <button className="ed-add-btn" onClick={loraAdd}><Icon name="plus" size={11}/>Add</button>
            </div>
            {loras.length>0
              ?<div className="ed-lora-list">
                <div className="ed-lora-header"><span>Name</span><span>Wt</span></div>
                {loras.map((l,i)=><LoraRow key={i} lora={l} idx={i} onChange={loraChange} onRemove={loraRemove}/>)}
              </div>
              :<div className="ed-empty-loras">No LoRAs attached</div>}
          </div>
          <button className="action-btn action-btn--primary" style={{width:'100%',justifyContent:'center',marginTop:'auto'}}
            onClick={()=>onToast((name||tag)+' saved!')}>
            <Icon name="export" size={14}/>Save Changes
          </button>
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { ShotDetailOverlay, WanSviChainDrawer, EntityDetailOverlay });