import { Modal } from './Modal';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, BedDouble, Clapperboard, Grid2X2, House, Layers, Moon, PersonStanding, Play, Plus, Sun, Thermometer, Zap } from 'lucide-react';
import { getAssetUrl } from '../utils/assets';
import './ExploreScreen.css';

const scenes = [
  { name: 'Good Night', description: 'Turn off lights, set AC, secure home', Icon: BedDouble, theme: 'night' },
  { name: 'Good Morning', description: 'Open curtains, lights on, ready to start', Icon: Sun, theme: 'morning' },
  { name: 'Movie Time', description: 'Dim lights, set perfect ambience', Icon: Clapperboard, theme: 'movie' },
];
const products = [
  { name: 'Neuro Touch Panel', description: 'Smart control for your space', position: null },
  { name: 'Smart Relay', description: 'Control lights, fans and more', position: '0%' },
  { name: 'Motion Sensor', description: 'Detect movement and trigger actions', position: '50%' },
  { name: 'Smart Plug', description: 'Make any device smart', position: '100%' },
];
const banners = [
  { title: 'Make Your Space Smarter', description: 'Automation, control and comfort – all in one place.' },
  { title: 'A Scene for Every Moment', description: 'Discover a calmer, more connected home.' },
  { title: 'Bring Your Home Together', description: 'Explore devices for every corner of your space.' },
];

export function ExploreScreen({ onBrowseDevices }: { onBrowseDevices?: () => void } = {}) {
  const kiosk = document.documentElement?.dataset.kiosk === 'true';
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [category, setCategory] = useState('Scenes');
  const [collection, setCollection] = useState<'scenes' | 'automations' | 'devices' | 'tips' | null>(null);
  const [preview, setPreview] = useState<{ title: string; description: string } | null>(null);
  const touch = useRef(0);
  const screen = useRef<HTMLElement>(null);
  const libraryTitle = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const scroller = screen.current?.closest('main');
    if (scroller) scroller.scrollTop = 0;
    if (collection) libraryTitle.current?.focus({ preventScroll: true });
  }, [collection]);
  useEffect(() => {
    if (kiosk || collection || paused || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !preview && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) setSlide(value => (value + 1) % banners.length);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [preview, collection, paused, kiosk]);
  const open = (title: string, description: string) => setPreview({ title, description });
  const sectionHeading = (title: string, target: 'scenes' | 'automations' | 'devices') => <div className="explore-section-heading">
    <h2>{title}</h2><button type="button" aria-label={'View all '+title.toLowerCase()} onClick={() => setCollection(target)}>View all<ArrowRight size={15} /></button>
  </div>;

  if (collection) return <section ref={screen} className="explore-design" aria-label="Explore library"><button type="button" className="min-h-11 font-semibold text-sky-800" onClick={() => setCollection(null)}>← Back to Explore</button><h1 ref={libraryTitle} tabIndex={-1} className="my-3 text-2xl font-bold">{collection === 'scenes' ? 'Scene inspiration' : collection === 'automations' ? 'Automation concepts' : collection === 'devices' ? 'Device models' : 'Smart-home guides'}</h1>
    <p className="mb-4 text-sm leading-relaxed text-slate-600">{collection === 'devices' ? 'Browse the supported device catalog to check models and setup availability. Opening the catalog does not pair or purchase a device.' : 'These are ideas and guides. No installable templates are available in this version, and browsing does not change devices. Create supported scenes and timed schedules in Routines.'}</p>
    <ul className="space-y-3">{(collection === 'scenes' ? [...scenes.map(item => ({ title: item.name, detail: item.description })), {title:'Away from home',detail:'Review which lights and equipment should be off when you leave.'},{title:'Welcome home',detail:'Choose your entrance and living-room lights for a manually created scene.'},{title:'Quiet evening',detail:'Choose a small set of lights for a calmer evening scene.'}]
      : collection === 'automations' ? [{title:'Motion lighting concept',detail:'Requires compatible sensor-trigger support. This is not an available automation template.'},{title:'Temperature concept',detail:'Requires supported sensors and climate controls. No automatic rule is installed here.'},{title:'Timed lights',detail:'You can create an ON-only or ON/OFF timed schedule in Routines using supported devices.'}]
      : collection === 'devices' ? products.map(item => ({title:item.name,detail:item.description}))
      : [{title:'Start with one room',detail:'Add a supported device, name it clearly, then confirm its connection before creating routines.'},{title:'Share with care',detail:'Use View only for observation, and choose room/device permissions in Home Management.'},{title:'Verify outcomes',detail:'A request sent is different from a matching device report. Check the equipment if a request is unconfirmed.'}]).map(item => <li key={item.title} className="rounded-2xl border border-white bg-white/85 p-4"><h2 className="font-bold">{item.title}</h2><p className="mt-2 text-sm leading-relaxed text-slate-600">{item.detail}</p></li>)}</ul>
    {collection === 'devices' && onBrowseDevices && <button type="button" className="mt-4 min-h-11 rounded-xl bg-sky-700 px-4 font-semibold text-white" onClick={onBrowseDevices}>Open supported device catalog</button>}
  </section>;

  return <section ref={screen} className="explore-design" aria-label="Explore overview">
    <header className="explore-intro"><h1>Explore</h1><p>Browse device models, ideas and guides.<br className="hidden sm:block" /> Inspiration previews do not activate devices or install templates.</p></header>

    <section className="explore-hero" aria-label="Smart home inspiration"
      onTouchStart={event => { touch.current = event.touches[0].clientX; }}
      onTouchEnd={event => { const distance = touch.current - event.changedTouches[0].clientX; if (Math.abs(distance) > 40) setSlide(value => (value + (distance > 0 ? 1 : 2)) % 3); }}>
      <div className="explore-hero-track" style={{ transform: 'translateX(-' + slide * 100 + '%)' }}>
        {banners.map((banner, index) => <div key={banner.title} className="explore-hero-panel" aria-hidden={index !== slide} inert={index !== slide}>
          <img src={getAssetUrl('explore/smart-home-hero.png')} alt="Blue sofa, floor lamp, houseplant and smart control panel in a sunlit living room" />
          <div className="explore-hero-copy"><span>SMART HOME</span><h2>{banner.title}</h2><p>{banner.description}</p>
            <button type="button" onClick={() => setCollection('scenes')}>Browse inspiration<ArrowRight size={16} /></button>
          </div>
        </div>)}
      </div>
    </section>
    <div className="explore-hero-dots" role="group" aria-label="Inspiration slides">{banners.map((item, index) => <button key={item.title} type="button" aria-label={`Show slide ${index + 1}`} aria-pressed={slide === index} onClick={() => { setPaused(true); setSlide(index); }}><span /></button>)}</div>
    {kiosk ? <p className="explore-manual-slides text-sm text-slate-600">Choose a slide to browse. Slides stay still on this display.</p> : <button type="button" className="min-h-11 px-3 text-sm font-semibold text-sky-800" aria-pressed={paused} onClick={() => setPaused(value => !value)}>{paused ? 'Resume inspiration slides' : 'Pause inspiration slides'}</button>}

    <div className="explore-categories" role="group" aria-label="Explore categories">{[
      { name: 'Scenes', description: 'One-tap control', Icon: House, id: 'explore-scenes' },
      { name: 'Automations', description: 'Set it and forget', Icon: Zap, id: 'explore-automations' },
      { name: 'Devices', description: 'Add & discover', Icon: Layers, id: 'explore-products' },
      { name: 'More', description: 'Tips, guides & more', Icon: Grid2X2, id: '' },
    ].map(({ name, description, Icon, id }) => <button key={name} type="button" aria-pressed={category === name} onClick={() => {
      setCategory(name);
      if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      else setCollection('tips');
    }}><Icon aria-hidden="true" /><strong>{name}</strong><span>{description}</span></button>)}</div>

    <section id="explore-scenes">
      {sectionHeading('Scene inspiration', 'scenes')}
      <div className="explore-scenes">{scenes.map(({ name, description, Icon, theme }) => <article key={name} className={'explore-scene ' + theme}>
        <div className="explore-scene-art"><Icon aria-hidden="true" />{theme === 'morning' ? <Sun aria-hidden="true" /> : theme === 'night' ? <Moon aria-hidden="true" /> : <Clapperboard aria-hidden="true" />}</div>
        <div className="explore-scene-copy"><h3>{name}</h3><p>{description}</p></div>
        <button type="button" aria-label={`Preview ${name}`} onClick={() => open(name, description)}><Play size={14} fill="currentColor" /></button>
      </article>)}</div>
    </section>

    <section id="explore-automations">
      {sectionHeading('Automation concepts', 'automations')}
      <div className="explore-automations">
        <article><span className="explore-automation-icon"><PersonStanding /></span><div><h3>Motion Based Lighting</h3><p>Turn on lights when movement is detected</p></div>
          <button type="button" aria-label="Preview motion lighting concept" className="explore-plus" onClick={() => open('Motion lighting concept', 'Inspiration only. Sensor-trigger automation templates are not available here; no devices were changed.')}><Play size={16} /></button>
        </article>
        <article><span className="explore-automation-icon"><Thermometer /></span><div><h3>Temperature Control</h3><p>Keep your room comfortable automatically</p></div>
          <button type="button" aria-label="Preview temperature control" className="explore-plus" onClick={() => open('Temperature Control', 'Inspiration only. Requires compatible sensors and climate controls; no automation rule is installed here.')}><Plus size={19} /></button>
        </article>
      </div>
    </section>

    <section id="explore-products">
      {sectionHeading('Device models', 'devices')}
      <div className="explore-products">{products.map(product => <article key={product.name}>
        {product.position === null ? <img className="explore-product-photo" src={getAssetUrl('8S.png')} alt="Neuro Touch panel" /> :
          <div className="explore-product-photo explore-product-sprite" role="img" aria-label={product.name} style={{ backgroundImage: `url("${getAssetUrl('explore/device-products.png')}")`, backgroundPosition: `${product.position} center` }} />}
        <h3>{product.name}</h3><p>{product.description}</p>
        <button type="button" onClick={() => onBrowseDevices ? onBrowseDevices() : setCollection('devices')} aria-label={`Browse models like ${product.name}`}>Browse models<ArrowRight size={13} /></button>
      </article>)}</div>
    </section>

    {preview && <Modal title={preview.title} onClose={() => setPreview(null)}>
      <span className="text-xs font-bold tracking-widest text-sky-600">INSPIRATION PREVIEW · NOT AN ACTIVE TEMPLATE</span>
      <p className="mt-3 text-sm leading-relaxed text-slate-600">{preview.description}</p>
      <button type="button" onClick={() => setPreview(null)} className="mt-5 min-h-11 rounded-full bg-sky-500 px-6 font-bold text-white">Done</button>
    </Modal>}
  </section>;
}
