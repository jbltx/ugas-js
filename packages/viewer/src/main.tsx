import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import { loadFromUrl, type Loaded } from './load.ts';
import { Scene, DT } from './Scene.tsx';
import { Hud } from './Hud.tsx';
import { bindKeyboard } from './keys.ts';
import { ReplayPage } from './replay/Replay.tsx';

const params = new URLSearchParams(location.search);
const paused = params.get('paused') === '1';

function App() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    loadFromUrl(params).then(setLoaded, (e: unknown) =>
      setLoaded({ ok: false, game: params.get('game') ?? 'arena', issues: [{ path: '(load)', message: String(e) }] }));
  }, []);
  const port = loaded?.ok ? loaded.world : null;
  useEffect(() => (port ? bindKeyboard((k, v) => port.setRawInput(k, v)) : undefined), [port]);

  if (!loaded) return <div className="issues">Loading…</div>;
  if (!loaded.ok) {
    return (
      <div className="issues">
        <h2>Cannot load game '{loaded.game}'</h2>
        <ul>{loaded.issues.map((i, n) => <li key={n}><b>{i.path}</b>: {i.message}</li>)}</ul>
      </div>
    );
  }
  return (
    <>
      <Canvas camera={{ fov: 50, position: [0, 10, 10] }}>
        <Physics timeStep={DT} paused={paused}>
          <Scene port={loaded.world} paused={paused} />
        </Physics>
      </Canvas>
      <Hud port={loaded.world} game={loaded.game} />
      <div className="hint">WASD to move{paused ? ' · paused: drive with window.ugas.advance()' : ''}</div>
    </>
  );
}

// ?replay=1 opens the replay page (plain DOM, no scene); the game viewer is the default.
createRoot(document.getElementById('root')!).render(params.get('replay') === '1' ? <ReplayPage /> : <App />);
