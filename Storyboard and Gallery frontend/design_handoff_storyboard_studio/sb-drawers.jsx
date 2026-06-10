// sb-drawers.jsx — Tool panel drawers (Generate, Edit, Video, Details, Dialogue, Delete)

// Expression labels — no emoji, just text labels styled as chips
const EXPRESSIONS = [
  {label:'happy'},{label:'sad'},{label:'angry'},
  {label:'surprised'},{label:'thinking'},{label:'embarrassed'},
  {label:'serious'},{label:'laughing'},
];

function DrawerShell({title, accent, onClose, children, footer}) {
  return <>
    <div className="drawer-backdrop" onMouseDown={onClose}/>
    <div className="drawer" onMouseDown={e=>e.stopPropagation()}>
      <div className="drawer-handle"><div className="drawer-handle-bar"/></div>
      <div className="drawer-header">
        <div className="drawer-title" style={{color:accent}}>{title}</div>
        <button className="drawer-close" onClick={onClose}><Icon name="close" size={14}/></button>
      </div>
      <div className="drawer-body">{children}</div>
      {footer && <div className="drawer-footer">{footer}</div>}
    </div>
  </>;
}

function GenerateDrawer({shot, onClose, onToast}) {
  const [seed, setSeed] = React.useState('-1');
  return <DrawerShell title={<><Icon name="sparkle" size={16}/>Generate</>} accent="var(--yellow)" onClose={onClose}
    footer={<>
      <button className="action-btn action-btn--ghost" onClick={onClose}>Cancel</button>
      <button className="action-btn action-btn--primary" onClick={()=>{onToast('Generating '+shot.label+'…');onClose();}}><Icon name="sparkle" size={15}/>Generate Image</button>
    </>}>
    <div className="gen-entities">
      {[{label:'Style',val:shot.style,icon:'palette'},{label:'Character',val:shot.character,icon:'person'},
        {label:'Location',val:shot.location,icon:'pin'},{label:'Pose',val:shot.pose,icon:'pose'}].map(e=>(
        <div key={e.label} className="gen-entity-card">
          <div className="gen-entity-icon"><Icon name={e.icon} size={22} style={{color:'var(--muted)'}}/></div>
          <div className="gen-entity-label">{e.label}</div>
          <div className="gen-entity-val">{e.val||'—'}</div>
        </div>
      ))}
    </div>
    <div className="gen-row">
      <span className="gen-hint">Seed</span>
      <input className="gen-input" value={seed} onChange={e=>setSeed(e.target.value)} style={{maxWidth:100}} placeholder="-1 random"/>
      <span className="gen-hint">Steps</span>
      <input className="gen-input" defaultValue="20" style={{maxWidth:70}}/>
      <span className="gen-hint">CFG</span>
      <input className="gen-input" defaultValue="7.0" style={{maxWidth:70}}/>
    </div>
  </DrawerShell>;
}

function EditDrawer({shot, onClose, onToast}) {
  const [tab, setTab] = React.useState('instruct');
  const [angle, setAngle] = React.useState('');
  const angles = ['Front','Side','High','Low','Dutch','POV','Wide','Close'];
  return <DrawerShell title={<><Icon name="pencil" size={16}/>Edit Image</>} accent="var(--orange)" onClose={onClose}
    footer={<>
      <button className="action-btn action-btn--ghost" onClick={onClose}>Cancel</button>
      <button className="action-btn action-btn--orange" onClick={()=>{onToast('Applying edit…');onClose();}}><Icon name="pencil" size={15}/>Apply Edit</button>
    </>}>
    <div className="edit-tabs">
      {[{id:'instruct',label:'Instruct',icon:'bubble'},{id:'inpaint',label:'Inpaint',icon:'brush'},{id:'camera',label:'Camera',icon:'camera'}].map(t=>(
        <button key={t.id} className={`edit-tab ${tab===t.id?'active':''}`} onClick={()=>setTab(t.id)}><Icon name={t.icon} size={13}/>{t.label}</button>
      ))}
    </div>
    <div className="edit-area">
      {tab==='instruct' && <textarea className="edit-textarea" rows="3" placeholder="Describe the change — e.g. 'make the sky stormy', 'change outfit to red jacket'…"/>}
      {tab==='inpaint' && <div style={{textAlign:'center',padding:'1.2rem 1rem',color:'var(--muted)',fontSize:'0.82rem',fontWeight:700}}>
        <Icon name="brush" size={28} style={{marginBottom:8,color:'var(--muted)'}}/><br/>Inpaint canvas opens in full screen<br/><span style={{fontSize:'0.7rem',opacity:0.7,display:'block',marginTop:4}}>Mask the area you want to change, then describe the edit</span>
      </div>}
      {tab==='camera' && <>
        <div style={{fontSize:'0.7rem',fontWeight:800,color:'var(--muted)',marginBottom:'0.5rem',textTransform:'uppercase',letterSpacing:'0.07em'}}>Camera Angle</div>
        <div className="angle-grid">{angles.map(a=><button key={a} className={`angle-btn ${angle===a?'active':''}`} onClick={()=>setAngle(a)}>{a}</button>)}</div>
      </>}
    </div>
  </DrawerShell>;
}

function VideoDrawer({shot, onClose, onToast}) {
  const [len, setLen] = React.useState(5);
  const [fps, setFps] = React.useState(24);
  return <DrawerShell title={<><Icon name="video" size={16}/>Generate Video</>} accent="var(--blue)" onClose={onClose}
    footer={<>
      <button className="action-btn action-btn--ghost" onClick={onClose}>Cancel</button>
      <button className="action-btn action-btn--blue" onClick={()=>{onToast('Video queued…');onClose();}}><Icon name="video" size={15}/>Generate Video</button>
    </>}>
    <div className="vid-frames">
      <div className="vid-frame">
        {shot.hasImage ? <div style={{width:'100%',height:'100%',background:shot.grad,borderRadius:10}}/> : <div className="img-placeholder" style={{borderRadius:10}}><Icon name="image" size={28} style={{color:'rgba(90,65,40,.2)'}}/></div>}
        <div className="vid-frame-label">Start Frame</div>
      </div>
      <div className="vid-arrow"><Icon name="next" size={18} style={{color:'var(--muted)'}}/></div>
      <div className="vid-frame" style={{background:'var(--surf2)',borderStyle:'dashed',flexDirection:'column',gap:4}}>
        <Icon name="image" size={24} style={{color:'var(--muted)'}}/>
        <span style={{fontSize:'0.65rem',fontWeight:700,color:'var(--muted)',textAlign:'center'}}>End Frame<br/>(next shot)</span>
      </div>
    </div>
    <div className="vid-sliders">
      {[{l:'Length',v:len,s:setLen,min:1,max:12,step:0.5,unit:'s'},{l:'FPS',v:fps,s:setFps,min:12,max:60,step:6,unit:''}].map(r=>(
        <div key={r.l} className="vid-slider-row">
          <span className="vid-slider-label">{r.l}</span>
          <input type="range" className="vid-slider" min={r.min} max={r.max} step={r.step} value={r.v} onChange={e=>r.s(e.target.value)}/>
          <span className="vid-slider-val">{r.v}{r.unit}</span>
        </div>
      ))}
    </div>
  </DrawerShell>;
}

function DetailsDrawer({shot, onClose, onToast}) {
  return <DrawerShell title={<><Icon name="search" size={16}/>Shot Details</>} accent="var(--green)" onClose={onClose}
    footer={<>
      <button className="action-btn action-btn--ghost" onClick={()=>{onToast('Prompt copied!');onClose();}}><Icon name="copy" size={14}/>Copy Prompt</button>
      <button className="action-btn action-btn--ghost" onClick={onClose}>Close</button>
    </>}>
    <div className="detail-layout">
      <div className="detail-img">
        {shot.hasImage ? <div style={{width:'100%',height:'100%',background:shot.grad}}/> : <div className="img-placeholder" style={{height:'100%',borderRadius:12}}><Icon name="image" size={28} style={{color:'rgba(90,65,40,.2)'}}/></div>}
      </div>
      <div className="detail-meta">
        {[{l:'Shot',v:shot.label},{l:'Scene',v:shot.scene?.replace(/_/g,' ')},{l:'Style',v:shot.style},
          {l:'Character',v:shot.character},{l:'Location',v:shot.location},{l:'Pose',v:shot.pose},
          shot.expression&&{l:'Expression',v:shot.expression}].filter(Boolean).map(r=>(
          <div key={r.l} className="detail-row">
            <span className="detail-row-label">{r.l}</span>
            <span className="detail-row-val">{r.v||'—'}</span>
          </div>
        ))}
        {shot.dialogue&&<div className="detail-prompt">"{shot.speaker}: {shot.dialogue}"</div>}
      </div>
    </div>
  </DrawerShell>;
}

function DialogueDrawer({shot, onClose, onToast}) {
  const [speaker, setSpeaker] = React.useState(shot.speaker||'');
  const [expr, setExpr] = React.useState(shot.expression||'');
  const [text, setText] = React.useState(shot.dialogue||'');
  return <DrawerShell title={<><Icon name="bubble" size={16}/>Dialogue</>} accent="var(--purple)" onClose={onClose}
    footer={<>
      <button className="action-btn action-btn--ghost" onClick={onClose}>Cancel</button>
      <button className="action-btn action-btn--purple" onClick={()=>{onToast('Dialogue saved!');onClose();}}>Save</button>
    </>}>
    <div className="dialogue-speaker">
      <Icon name="speaker" size={22} style={{color:'var(--muted)',flexShrink:0}}/>
      <input className="dialogue-speaker-input" value={speaker} onChange={e=>setSpeaker(e.target.value)} placeholder="Speaker name…"/>
    </div>
    <div className="expr-grid">
      {EXPRESSIONS.map(e=>(
        <button key={e.label} className={`expr-btn ${expr===e.label?'active':''}`} onClick={()=>setExpr(e.label)}>
          {e.label}
        </button>
      ))}
    </div>
    <textarea className="dialogue-textarea" rows="3" value={text} onChange={e=>setText(e.target.value)} placeholder="Write dialogue here…"/>
  </DrawerShell>;
}

function DeleteDrawer({shot, onClose, onDelete}) {
  return <DrawerShell title={<><Icon name="trash" size={16}/>Remove Shot?</>} accent="var(--red)" onClose={onClose}>
    <div className="delete-layout">
      <div className="delete-shot-preview">
        {shot.hasImage ? <div style={{width:'100%',height:'100%',background:shot.grad}}/> : <div className="img-placeholder" style={{height:'100%',borderRadius:12}}><Icon name="image" size={28} style={{color:'rgba(90,65,40,.2)'}}/></div>}
      </div>
      <div className="delete-msg">
        <h3>Delete {shot.label}?</h3>
        <p>This will permanently remove this shot from your storyboard. This action cannot be undone.</p>
        <div className="delete-actions">
          <button className="action-btn action-btn--ghost" onClick={onClose}>Keep it</button>
          <button className="action-btn action-btn--danger" onClick={()=>{onDelete(shot.id);onClose();}}>Yes, delete</button>
        </div>
      </div>
    </div>
  </DrawerShell>;
}

// ── New Shot Drawer ───────────────────────────────────────────────────────
const ENTITY_OPTS = {
  styles:     [{id:'st1',tag:'anime'},{id:'st2',tag:'painterly'},{id:'st3',tag:'flat'}],
  characters: [{id:'ch1',tag:'yuki'},{id:'ch2',tag:'hana'},{id:'ch3',tag:'sensei'}],
  locations:  [{id:'lo1',tag:'classroom'},{id:'lo2',tag:'rooftop'},{id:'lo3',tag:'park'}],
  actions:    [{id:'ac1',tag:'standing'},{id:'ac2',tag:'sitting'},{id:'ac3',tag:'closeup'}],
};
const EXPRS_NS=[{l:'',e:'—'},{l:'happy'},{l:'sad'},{l:'angry'},{l:'surprised'},{l:'thinking'},{l:'embarrassed'},{l:'serious'},{l:'laughing'}];

const PICKER_ICON = {styles:'palette',characters:'person',locations:'pin',actions:'pose'};

function EntityPicker({type, label, icon, selected, onSelect}) {
  const opts = ENTITY_OPTS[type] || [];
  return (
    <div className="ns-picker">
      <div className="ns-picker-label" style={{display:'flex',alignItems:'center',gap:'.3rem'}}><Icon name={icon||PICKER_ICON[type]||'layers'} size={13}/>{label}</div>
      <div className="ns-picker-opts">
        {opts.map(e => (
          <button key={e.id} className={`ns-opt ${selected===e.id?'active':''}`} onClick={()=>onSelect(selected===e.id?null:e.id)}>
            <span>{e.tag}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function NewShotDrawer({onClose, onAdd}) {
  const [scene,  setScene]  = React.useState('');
  const [label,  setLabel]  = React.useState('');
  const [style,  setStyle]  = React.useState('st1');
  const [char,   setChar]   = React.useState('ch1');
  const [loc,    setLoc]    = React.useState('lo1');
  const [action, setAction] = React.useState('ac1');
  const [speaker,setSpeaker]= React.useState('');
  const [expr,   setExpr]   = React.useState('');
  const [dlg,    setDlg]    = React.useState('');
  const [mode,   setMode]   = React.useState('scene');

  const resolve = (type, id) => (ENTITY_OPTS[type]||[]).find(e=>e.id===id);

  const handleAdd = () => {
    const styleE = resolve('styles',style), charE = resolve('characters',char),
          locE   = resolve('locations',loc), actE  = resolve('actions',action);
    onAdd({
      id: 'shot_'+Date.now().toString(36),
      label: label || 'New Shot',
      scene: scene || 'untitled',
      style: styleE?.tag||'', character: charE?.tag||'',
      location: locE?.tag||'', pose: actE?.tag||'',
      speaker, expression: expr, dialogue: dlg,
      renderMode: mode, hasImage: false, grad: '',
    });
    onClose();
  };

  return <DrawerShell title={<><Icon name="plus" size={16}/>New Shot</>} accent="var(--green)" onClose={onClose}
    footer={<>
      <button className="action-btn action-btn--ghost" onClick={onClose}>Cancel</button>
      <button className="action-btn action-btn--primary" onClick={handleAdd}><Icon name="plus" size={14}/>Add Shot</button>
    </>}>
    <div className="ns-form">
      <div className="ns-row">
        <div className="ns-field">
          <label>Scene</label>
          <input className="gen-input" value={scene} onChange={e=>setScene(e.target.value)} placeholder="e.g. classroom_day"/>
        </div>
        <div className="ns-field">
          <label>Shot label</label>
          <input className="gen-input" value={label} onChange={e=>setLabel(e.target.value)} placeholder="Shot 01"/>
        </div>
        <div className="ns-field ns-field--sm">
          <label>Mode</label>
          <select className="gen-input" value={mode} onChange={e=>setMode(e.target.value)}>
            <option value="scene">Scene</option>
            <option value="sprite">Sprite</option>
            <option value="bg">BG only</option>
          </select>
        </div>
      </div>
      <EntityPicker type="styles"     label="Style"     selected={style}  onSelect={setStyle}/>
      <EntityPicker type="characters" label="Character" selected={char}   onSelect={setChar}/>
      <EntityPicker type="locations"  label="Location"  selected={loc}    onSelect={setLoc}/>
      <EntityPicker type="actions"    label="Pose"      selected={action} onSelect={setAction}/>
      <div className="ns-divider"/>
      <div className="ns-row">
        <div className="ns-field">
          <label>Speaker</label>
          <input className="gen-input" value={speaker} onChange={e=>setSpeaker(e.target.value)} placeholder="Character name"/>
        </div>
        <div className="ns-field">
          <label>Expression</label>
          <select className="gen-input" value={expr} onChange={e=>setExpr(e.target.value)}>
            {EXPRS_NS.map(x=><option key={x.l} value={x.l}>{x.l||'none'}</option>)}
          </select>
        </div>
      </div>
      <textarea className="dialogue-textarea" rows={2} value={dlg} onChange={e=>setDlg(e.target.value)} placeholder="Dialogue line (optional)…"/>
    </div>
  </DrawerShell>;
}

Object.assign(window, { GenerateDrawer, EditDrawer, VideoDrawer, DetailsDrawer, DialogueDrawer, DeleteDrawer, NewShotDrawer });
