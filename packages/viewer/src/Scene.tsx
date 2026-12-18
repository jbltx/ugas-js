import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  CapsuleCollider, CuboidCollider, RigidBody, useAfterPhysicsStep, useBeforePhysicsStep, useRapier,
  type RapierRigidBody,
} from '@react-three/rapier';
import { Quaternion, Vector3 } from 'three';
import type { InstanceSnapshot, RegionSnapshot, SpawnPointSnapshot, ViewerPort } from '@ugas/runtime';
import { makeHook } from './agent.ts';

export const DT = 1 / 60;
const RADIUS = 0.4;
const HALF = 0.5;
const CENTER = HALF + RADIUS; // capsule centre above the feet

function colorOf(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return `hsl(${(h >>> 0) % 360}, 60%, 55%)`;
}

type Bodies = Map<string, RapierRigidBody>;

function Placement({ inst, bodies }: { inst: InstanceSnapshot; bodies: Bodies }) {
  // Initial pose only; afterwards the body owns its pose.
  const [start] = useState(() => ({
    position: [inst.position![0], inst.position![1] + CENTER, inst.position![2]] as [number, number, number],
    quaternion: [...inst.rotation] as [number, number, number, number],
  }));
  return (
    <RigidBody
      type="dynamic"
      colliders={false}
      lockRotations
      position={start.position}
      quaternion={start.quaternion}
      ref={(b) => {
        if (b) bodies.set(inst.id, b);
        else bodies.delete(inst.id);
      }}
    >
      <CapsuleCollider args={[HALF, RADIUS]} />
      <mesh castShadow>
        <capsuleGeometry args={[RADIUS, HALF * 2, 4, 12]} />
        <meshStandardMaterial color={colorOf(inst.controller)} />
      </mesh>
      <mesh position={[0, HALF * 0.6, RADIUS]}>
        <boxGeometry args={[0.2, 0.1, 0.1]} />
        <meshStandardMaterial color="#222" />
      </mesh>
    </RigidBody>
  );
}

function Region({ r }: { r: RegionSnapshot }) {
  const mat = <meshStandardMaterial color="#ff7043" transparent opacity={0.25} depthWrite={false} />;
  if (r.shape === 'Sphere') {
    return <mesh position={[...r.origin]}><sphereGeometry args={[r.radius ?? 1, 24, 16]} />{mat}</mesh>;
  }
  if (r.shape === 'Box') {
    const h = r.halfExtents ?? [1, 1, 1];
    return (
      <mesh position={[...r.origin]} quaternion={[...(r.orientation ?? [0, 0, 0, 1])] as [number, number, number, number]}>
        <boxGeometry args={[h[0] * 2, h[1] * 2, h[2] * 2]} />{mat}
      </mesh>
    );
  }
  // Capsule from origin + p0 -> p1 (segment endpoints relative to origin).
  const p0 = new Vector3(...(r.p0 ?? [0, 0, 0])).add(new Vector3(...r.origin));
  const p1 = new Vector3(...(r.p1 ?? [0, 1, 0])).add(new Vector3(...r.origin));
  const len = p0.distanceTo(p1);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
  const mid = p0.clone().add(p1).multiplyScalar(0.5);
  return (
    <mesh position={mid} quaternion={q}>
      <capsuleGeometry args={[r.radius ?? 0.5, len, 4, 16]} />{mat}
    </mesh>
  );
}

function SpawnMarker({ s }: { s: SpawnPointSnapshot }) {
  return (
    <mesh position={[s.position[0], s.position[1] + 0.01, s.position[2]]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.25, 0.4, 24]} />
      <meshBasicMaterial color="#4fc3f7" />
    </mesh>
  );
}

/** Ticks the runtime once per physics step, applies intents, reports anchors, drives the camera and the agent hook. */
function Driver({ port, bodies, paused }: { port: ViewerPort; bodies: Bodies; paused: boolean }) {
  const { step } = useRapier();
  const waiters = useRef<{ left: number; resolve: () => void }[]>([]);

  useBeforePhysicsStep(() => {
    port.advance(DT);
    for (const i of port.getSnapshot().instances) {
      const b = i.intent && bodies.get(i.id);
      if (!b || !i.intent) continue;
      const v = b.linvel();
      b.setLinvel({ x: i.intent.velocity[0], y: v.y, z: i.intent.velocity[2] }, true);
    }
  });

  useAfterPhysicsStep(() => {
    for (const [id, b] of bodies) {
      const t = b.translation();
      const r = b.rotation();
      port.setAnchorPose(id, [t.x, t.y - CENTER, t.z], [r.x, r.y, r.z, r.w]);
    }
    for (const w of waiters.current) w.left--;
    const done = waiters.current.filter((w) => w.left <= 0);
    waiters.current = waiters.current.filter((w) => w.left > 0);
    for (const w of done) w.resolve();
  });

  useEffect(() => {
    window.ugas = makeHook({
      snapshot: () => port.getSnapshot(),
      set: (input, value) => port.setRawInput(input, value),
      advance: (seconds) => {
        const n = Math.round(seconds * 60);
        if (n <= 0) return Promise.resolve();
        if (paused) {
          for (let k = 0; k < n; k++) step(DT);
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => waiters.current.push({ left: n, resolve }));
      },
    });
    return () => {
      delete window.ugas;
      window.ugasReady = false;
    };
  }, [port, step, paused]);

  const target = useMemo(() => new Vector3(), []);
  const first = useRef(true);
  useFrame(({ camera }, delta) => {
    const id = port.getSnapshot().instances.find((i) => i.controlled)?.id;
    const b = id ? bodies.get(id) : undefined;
    if (b) {
      const t = b.translation();
      target.set(t.x, t.y, t.z);
    }
    const desired = new Vector3(target.x, target.y + 10, target.z + 10);
    camera.position.lerp(desired, first.current ? 1 : Math.min(1, delta * 4));
    camera.lookAt(camera.position.x, target.y, camera.position.z - 10);
    if (first.current) {
      first.current = false;
      window.ugasReady = true;
    }
  });
  return null;
}

export function Scene({ port, paused }: { port: ViewerPort; paused: boolean }) {
  const bodies = useMemo<Bodies>(() => new Map(), []);
  // Layout is fixed at load; bodies own positions afterwards.
  const [initial] = useState(() => port.getSnapshot());
  return (
    <>
      <ambientLight intensity={0.5} />
      <directionalLight position={[10, 20, 10]} intensity={1.5} />
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[100, 0.5, 100]} position={[0, -0.5, 0]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[200, 200]} />
          <meshStandardMaterial color="#3a4048" />
        </mesh>
      </RigidBody>
      <gridHelper args={[200, 200, '#555', '#444']} position={[0, 0.002, 0]} />
      {initial.instances.filter((i) => i.position).map((i) => <Placement key={i.id} inst={i} bodies={bodies} />)}
      {initial.regions.map((r) => <Region key={r.name} r={r} />)}
      {initial.spawnPoints.map((s) => <SpawnMarker key={s.name} s={s} />)}
      <Driver port={port} bodies={bodies} paused={paused} />
    </>
  );
}
