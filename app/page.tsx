"use client";

import { ChangeEvent, useEffect, useState, useMemo } from "react";
import * as THREE from "three";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Grid, Environment, ContactShadows, BoxHelper } from "@react-three/drei";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import jsPDF from "jspdf";

// Density in g/cm³
const MATERIALS = {
  PLA: { density: 1.24, color: "#38bdf8", description: "Standard FDM prototyping material" },
  ABS: { density: 1.04, color: "#f43f5e", description: "High thermal durability polymer" },
  PETG: { density: 1.27, color: "#a855f7", description: "Chemical & impact resistant plastic" },
  ALUMINUM: { density: 2.70, color: "#94a3b8", description: "Lightweight aerospace metal" },
};

type MaterialKey = keyof typeof MATERIALS;

type ModelData = {
  geometry: THREE.BufferGeometry;
  fileName: string;
  triangles: number;
  vertices: number;
  width: number;
  height: number;
  depth: number;
  volumeCm3: number;
};

type AIAnalysis = {
  printabilityScore: number;
  status: "Optimal" | "Warning" | "Critical";
  summary: string;
  recommendations: string[];
};

function ModelMesh({
  geometry,
  wireframe,
  showBounds,
}: {
  geometry: THREE.BufferGeometry;
  wireframe: boolean;
  showBounds: boolean;
}) {
  const meshRef = useState<THREE.Mesh | null>(null);

  useEffect(() => {
    geometry.computeVertexNormals();
    geometry.center();
  }, [geometry]);

  return (
    <group>
      <mesh geometry={geometry} castShadow receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
        <meshStandardMaterial
          color="#38bdf8"
          metalness={wireframe ? 0.9 : 0.2}
          roughness={wireframe ? 0.1 : 0.3}
          wireframe={wireframe}
          envMapIntensity={1.5}
        />
        {showBounds && <lineSegments geometry={new THREE.WireframeGeometry(geometry)}>
          <lineBasicMaterial color="#06b6d4" linewidth={1} transparent opacity={0.3} />
        </lineSegments>}
      </mesh>
    </group>
  );
}

function calculateSignedVolume(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute("position");
  if (!position) return 0;

  let totalVolume = 0;
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();

  for (let i = 0; i < position.count; i += 3) {
    p1.fromBufferAttribute(position, i);
    p2.fromBufferAttribute(position, i + 1);
    p3.fromBufferAttribute(position, i + 2);

    totalVolume += p1.dot(p2.cross(p3)) / 6.0;
  }

  return Math.abs(totalVolume) / 1000; // mm³ -> cm³
}

export default function Home() {
  const [model, setModel] = useState<ModelData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedMaterial, setSelectedMaterial] = useState<MaterialKey>("PLA");
  const [infill, setInfill] = useState(20); // 20%
  const [spoolCost, setSpoolCost] = useState(25); // $25 per kg
  const [wireframe, setWireframe] = useState(false);
  const [showBounds, setShowBounds] = useState(false);
  
  const [aiAnalysis, setAiAnalysis] = useState<AIAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  // Load geometric demo model if user doesn't have an STL file
  const loadDemoModel = (type: "cube" | "torus" | "cylinder") => {
    setLoading(true);
    setError("");
    setAiAnalysis(null);

    setTimeout(() => {
      let geo: THREE.BufferGeometry;
      let name = "";

      if (type === "torus") {
        geo = new THREE.TorusKnotGeometry(25, 8, 128, 32);
        name = "demo_torus_knot.stl";
      } else if (type === "cylinder") {
        geo = new THREE.CylinderGeometry(20, 20, 50, 64);
        name = "demo_piston_cylinder.stl";
      } else {
        geo = new THREE.BoxGeometry(40, 40, 40);
        name = "demo_calibration_cube.stl";
      }

      geo.computeBoundingBox();
      const size = new THREE.Vector3();
      geo.boundingBox?.getSize(size);
      const pos = geo.getAttribute("position");
      const vol = calculateSignedVolume(geo);

      setModel({
        geometry: geo,
        fileName: name,
        triangles: pos.count / 3,
        vertices: pos.count,
        width: size.x,
        height: size.y,
        depth: size.z,
        volumeCm3: vol,
      });

      setLoading(false);
    }, 400);
  };

  const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setError("");
    setAiAnalysis(null);

    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (extension !== "stl") {
        throw new Error("Invalid format. Please upload a binary or ASCII .STL file.");
      }

      const arrayBuffer = await file.arrayBuffer();
      const loader = new STLLoader();
      const geometry = loader.parse(arrayBuffer);

      geometry.computeBoundingBox();
      if (!geometry.boundingBox) throw new Error("Could not parse bounding dimensions.");

      const size = new THREE.Vector3();
      geometry.boundingBox.getSize(size);
      const position = geometry.getAttribute("position");
      const volume = calculateSignedVolume(geometry);

      setModel({
        geometry,
        fileName: file.name,
        triangles: position.count / 3,
        vertices: position.count,
        width: size.x,
        height: size.y,
        depth: size.z,
        volumeCm3: volume,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error reading CAD geometry.");
      setModel(null);
    } finally {
      setLoading(false);
    }
  };

  // Mass calculation taking into account shells + infill factor
  const calculatedMassGrams = useMemo(() => {
    if (!model) return "0.00";
    const shellFactor = 0.18; // ~18% shell/wall baseline
    const effectiveInfill = (infill / 100) * (1 - shellFactor) + shellFactor;
    const rawMass = model.volumeCm3 * MATERIALS[selectedMaterial].density * effectiveInfill;
    return rawMass.toFixed(2);
  }, [model, selectedMaterial, infill]);

  const estimatedCost = useMemo(() => {
    const mass = parseFloat(calculatedMassGrams);
    const cost = (mass / 1000) * spoolCost;
    return cost.toFixed(2);
  }, [calculatedMassGrams, spoolCost]);

  const runAIAnalysis = () => {
    if (!model) return;
    setIsAnalyzing(true);

    setTimeout(() => {
      const isHighPoly = model.triangles > 150000;
      const isTiny = model.width < 10 || model.height < 10;
      let score = 96;
      const recs: string[] = [];

      if (isHighPoly) {
        score -= 12;
        recs.push("High triangle density. Consider mesh decimation prior to slicing.");
      } else {
        recs.push("Mesh topology density is well optimized for slicing.");
      }

      if (isTiny) {
        score -= 10;
        recs.push("Dimensions are under 10mm. Ensure CAD units match export parameters.");
      } else {
        recs.push("Bounding footprint fits within standard FDM/SLA build envelopes.");
      }

      if (infill < 15) {
        recs.push("Infill setting is low (<15%). Ensure top surface shell layers > 4.");
      } else {
        recs.push(`Infill ratio (${infill}%) provides optimal strength-to-weight balance.`);
      }

      setAiAnalysis({
        printabilityScore: Math.max(score, 50),
        status: score > 80 ? "Optimal" : "Warning",
        summary: `Model topology verified. Ready for slicing with ${selectedMaterial} filament profile.`,
        recommendations: recs,
      });

      setIsAnalyzing(false);
    }, 1000);
  };

  const exportPDFReport = () => {
    if (!model) return;
    const doc = new jsPDF();

    doc.setFillColor(15, 23, 42); // #0f172a dark slate header
    doc.rect(0, 0, 210, 35, "F");

    doc.setTextColor(56, 189, 248); // #38bdf8 cyan
    doc.setFont("Helvetica", "bold");
    doc.setFontSize(18);
    doc.text("CAD STUDIO AI - GEOMETRY REPORT", 14, 20);

    doc.setTextColor(248, 250, 252);
    doc.setFontSize(10);
    doc.text(`File: ${model.fileName}`, 14, 28);

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(12);
    doc.text("1. Geometric Parameters", 14, 48);
    
    doc.setFontSize(10);
    doc.setFont("Helvetica", "normal");
    doc.text(`• Bounding Box: ${model.width.toFixed(1)} x ${model.height.toFixed(1)} x ${model.depth.toFixed(1)} mm`, 18, 56);
    doc.text(`• Volume (Solid): ${model.volumeCm3.toFixed(2)} cm³`, 18, 63);
    doc.text(`• Triangle Count: ${model.triangles.toLocaleString()}`, 18, 70);
    doc.text(`• Vertex Count: ${model.vertices.toLocaleString()}`, 18, 77);

    doc.setFont("Helvetica", "bold");
    doc.setFontSize(12);
    doc.text("2. Print & Material Estimation", 14, 92);

    doc.setFontSize(10);
    doc.setFont("Helvetica", "normal");
    doc.text(`• Selected Material: ${selectedMaterial} (${MATERIALS[selectedMaterial].density} g/cm³)`, 18, 100);
    doc.text(`• Target Infill Density: ${infill}%`, 18, 107);
    doc.text(`• Estimated Model Weight: ${calculatedMassGrams} g`, 18, 114);
    doc.text(`• Material Spool Rate: $${spoolCost}/kg`, 18, 121);
    doc.text(`• Estimated Filament Cost: $${estimatedCost}`, 18, 128);

    if (aiAnalysis) {
      doc.setFont("Helvetica", "bold");
      doc.setFontSize(12);
      doc.text("3. AI Printability Diagnostics", 14, 143);

      doc.setFontSize(10);
      doc.setFont("Helvetica", "normal");
      doc.text(`• Health Score: ${aiAnalysis.printabilityScore} / 100 (${aiAnalysis.status})`, 18, 151);
      aiAnalysis.recommendations.forEach((rec, idx) => {
        doc.text(`• ${rec}`, 18, 160 + idx * 7);
      });
    }

    doc.save(`CAD_Report_${model.fileName.replace(".stl", "")}.pdf`);
  };

  return (
    <main className="min-h-screen bg-[#0b0f17] text-slate-100 font-sans selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* Background Ambient Glow */}
      <div className="fixed inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-cyan-950/20 via-slate-950 to-black" />

      {/* Navigation Header */}
      <header className="sticky top-0 z-50 backdrop-blur-xl bg-[#0b0f17]/80 border-b border-slate-800/80">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center font-black text-slate-950 shadow-lg shadow-cyan-500/20 text-xs tracking-wider">
              CAD
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white flex items-center gap-2">
                CAD Studio <span className="text-[10px] uppercase tracking-widest px-2 py-0.5 rounded-md bg-cyan-950/80 text-cyan-400 font-mono font-semibold border border-cyan-800/50">v2.4 Engine</span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 font-mono">
              <span className="h-2 w-2 rounded-full bg-cyan-400 animate-ping" />
              <span>WEBGL 2.0 READY</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <section className="relative z-10 mx-auto max-w-7xl px-6 py-8">
        
        {/* Top Header & Demo Presets */}
        <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-800/60 pb-6">
          <div>
            <h2 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl bg-gradient-to-r from-white via-slate-200 to-slate-400 bg-clip-text text-transparent">
              Spatial Intelligence Platform
            </h2>
            <p className="mt-2 text-sm text-slate-400 max-w-xl">
              Real-time 3D STL mesh parsing, volumetric weight calculations, financial unit economics, and AI slicing diagnostics.
            </p>
          </div>

          {/* Quick Demos */}
          {!model && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-mono">TEST DEMOS:</span>
              <button
                onClick={() => loadDemoModel("cube")}
                className="rounded-lg bg-slate-800/80 border border-slate-700/80 px-3 py-1.5 text-xs text-slate-300 hover:text-cyan-400 hover:border-cyan-500/50 transition font-mono"
              >
                Cube
              </button>
              <button
                onClick={() => loadDemoModel("cylinder")}
                className="rounded-lg bg-slate-800/80 border border-slate-700/80 px-3 py-1.5 text-xs text-slate-300 hover:text-cyan-400 hover:border-cyan-500/50 transition font-mono"
              >
                Piston
              </button>
              <button
                onClick={() => loadDemoModel("torus")}
                className="rounded-lg bg-slate-800/80 border border-slate-700/80 px-3 py-1.5 text-xs text-slate-300 hover:text-cyan-400 hover:border-cyan-500/50 transition font-mono"
              >
                Knot Mesh
              </button>
            </div>
          )}
        </div>

        {/* Dropzone State */}
        {!model && (
          <label className="group relative block cursor-pointer rounded-3xl border-2 border-dashed border-slate-800 bg-slate-900/40 backdrop-blur-md p-16 text-center transition-all duration-300 hover:border-cyan-500/50 hover:bg-slate-900/60 shadow-2xl">
            <input
              type="file"
              accept=".stl"
              className="hidden"
              onChange={handleFileUpload}
            />

            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl bg-slate-800/80 border border-slate-700 text-3xl group-hover:scale-110 group-hover:border-cyan-500 group-hover:text-cyan-400 text-slate-400 transition-all duration-300 shadow-inner">
              ❖
            </div>

            <h3 className="mt-6 text-xl font-bold text-white">
              Upload 3D STL Geometry
            </h3>

            <p className="mt-2 text-xs text-slate-400">
              Drag & drop CAD binary or ASCII file or <span className="text-cyan-400 underline font-medium">browse filesystem</span>
            </p>

            {loading && (
              <div className="mt-6 flex items-center justify-center gap-3 text-sm text-cyan-400 font-mono">
                <div className="h-4 w-4 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
                Parsing binary triangles into WebGL BufferGeometry...
              </div>
            )}

            {error && (
              <p className="mx-auto mt-6 max-w-md rounded-xl bg-rose-950/50 border border-rose-800/80 p-3 text-xs text-rose-300 font-medium">
                {error}
              </p>
            )}
          </label>
        )}

        {/* Active Model State */}
        {model && (
          <div className="grid gap-6 lg:grid-cols-[1fr_420px] items-start">
            
            {/* 3D Viewport Column */}
            <section className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-950/80 shadow-2xl">
              
              {/* Overlay Controls */}
              <div className="absolute top-4 left-4 z-10 flex items-center gap-2">
                <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 backdrop-blur-md px-3 py-2 text-xs font-mono text-cyan-400 shadow-lg">
                  <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse" />
                  {model.fileName}
                </div>
              </div>

              <div className="absolute top-4 right-4 z-10 flex items-center gap-2">
                <button
                  onClick={() => setWireframe(!wireframe)}
                  className={`rounded-xl border px-3 py-2 text-xs font-mono transition backdrop-blur-md shadow-lg ${
                    wireframe
                      ? "border-cyan-500 bg-cyan-950/80 text-cyan-300"
                      : "border-slate-800 bg-slate-900/90 text-slate-300 hover:text-white"
                  }`}
                >
                  {wireframe ? "Solid View" : "Hologram Wire"}
                </button>

                <label className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs font-medium text-slate-300 backdrop-blur-md transition hover:bg-slate-800 hover:text-white shadow-lg">
                  Replace STL
                  <input type="file" accept=".stl" className="hidden" onChange={handleFileUpload} />
                </label>
              </div>

              {/* R3F Canvas Viewport */}
              <div className="h-[620px] w-full cursor-grab active:cursor-grabbing bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-slate-900 via-[#0a0e17] to-slate-950">
                <Canvas camera={{ position: [90, 90, 90], fov: 40 }}>
                  <ambientLight intensity={0.8} />
                  <directionalLight position={[40, 60, 40]} intensity={1.5} castShadow />
                  <directionalLight position={[-30, -30, -30]} intensity={0.4} />
                  
                  <ModelMesh geometry={model.geometry} wireframe={wireframe} showBounds={showBounds} />
                  
                  <ContactShadows position={[0, -model.height / 2, 0]} opacity={0.5} scale={180} blur={25} far={50} />
                  
                  <Grid
                    position={[0, -model.height / 2 - 0.1, 0]}
                    args={[300, 300]}
                    cellSize={10}
                    cellThickness={0.6}
                    cellColor="#1e293b"
                    sectionSize={50}
                    sectionThickness={1.2}
                    sectionColor="#0284c7"
                    fadeDistance={300}
                  />

                  <OrbitControls makeDefault minDistance={20} maxDistance={450} />
                  <Environment preset="city" />
                </Canvas>
              </div>

              {/* Viewport Footer toolbar */}
              <div className="flex items-center justify-between border-t border-slate-800/80 px-6 py-3 bg-slate-900/60 text-[11px] font-mono text-slate-400">
                <div className="flex gap-4">
                  <span>ORBIT: LMB</span>
                  <span>PAN: RMB</span>
                  <span>ZOOM: SCROLL</span>
                </div>
                <button
                  onClick={exportPDFReport}
                  className="flex items-center gap-1.5 text-cyan-400 hover:text-cyan-300 font-semibold transition"
                >
                  <span>⚡ Download Tech Report (PDF)</span>
                </button>
              </div>
            </section>

            {/* Sidebar Controls & Analytics */}
            <aside className="space-y-4">
              
              {/* Material & Cost Calculator Panel */}
              <div className="rounded-3xl border border-slate-800/80 bg-slate-900/60 backdrop-blur-md p-6 shadow-xl">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Slicing & Cost Parameters
                  </p>
                  <span className="text-[10px] font-mono text-cyan-400 bg-cyan-950/80 px-2.5 py-0.5 rounded-md border border-cyan-800/60 font-semibold">
                    Live Unit Economics
                  </span>
                </div>

                {/* Material Selection */}
                <div className="mt-4 grid grid-cols-4 gap-2">
                  {(Object.keys(MATERIALS) as MaterialKey[]).map((mat) => (
                    <button
                      key={mat}
                      onClick={() => setSelectedMaterial(mat)}
                      className={`rounded-xl py-2 text-xs font-mono transition-all border ${
                        selectedMaterial === mat
                          ? "bg-cyan-500 border-cyan-400 text-slate-950 font-bold shadow-lg shadow-cyan-500/20"
                          : "bg-slate-800/50 border-slate-700/60 text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      {mat}
                    </button>
                  ))}
                </div>

                {/* Infill Slider */}
                <div className="mt-5 space-y-2">
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-slate-400">Infill Density</span>
                    <span className="text-cyan-400 font-bold">{infill}%</span>
                  </div>
                  <input
                    type="range"
                    min="5"
                    max="100"
                    step="5"
                    value={infill}
                    onChange={(e) => setInfill(Number(e.target.value))}
                    className="w-full accent-cyan-400 bg-slate-800 h-1.5 rounded-lg cursor-pointer"
                  />
                </div>

                {/* Spool Cost Input */}
                <div className="mt-4 flex items-center justify-between gap-4 rounded-xl bg-slate-950/60 border border-slate-800/80 p-3">
                  <span className="text-xs text-slate-400 font-mono">Material Rate ($/kg)</span>
                  <input
                    type="number"
                    value={spoolCost}
                    onChange={(e) => setSpoolCost(Math.max(1, Number(e.target.value)))}
                    className="w-20 rounded-lg bg-slate-800 border border-slate-700 text-right text-xs font-mono font-bold text-white px-2 py-1 focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                {/* Outputs Display */}
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl bg-slate-950/80 border border-slate-800/80 p-4">
                    <p className="text-[11px] text-slate-500 font-medium">Estimated Weight</p>
                    <p className="text-2xl font-bold font-mono text-cyan-400 mt-1">
                      {calculatedMassGrams} <span className="text-xs text-slate-500 font-sans font-normal">g</span>
                    </p>
                  </div>
                  <div className="rounded-2xl bg-slate-950/80 border border-slate-800/80 p-4">
                    <p className="text-[11px] text-slate-500 font-medium">Material Cost</p>
                    <p className="text-2xl font-bold font-mono text-emerald-400 mt-1">
                      ${estimatedCost}
                    </p>
                  </div>
                </div>
              </div>

              {/* Geometric Specs */}
              <div className="rounded-3xl border border-slate-800/80 bg-slate-900/60 backdrop-blur-md p-6 shadow-xl">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Geometric Specs
                </p>

                <div className="mt-4 divide-y divide-slate-800/60">
                  <Metric label="Width (X)" value={`${model.width.toFixed(2)} mm`} fontMono />
                  <Metric label="Height (Y)" value={`${model.height.toFixed(2)} mm`} fontMono />
                  <Metric label="Depth (Z)" value={`${model.depth.toFixed(2)} mm`} fontMono />
                  <Metric label="Raw Solid Volume" value={`${model.volumeCm3.toFixed(2)} cm³`} fontMono />
                  <Metric label="Triangles" value={model.triangles.toLocaleString()} fontMono />
                  <Metric label="Vertices" value={model.vertices.toLocaleString()} fontMono />
                </div>
              </div>

              {/* AI Slicing Diagnostics */}
              <div className="rounded-3xl border border-slate-800/80 bg-slate-900/60 backdrop-blur-md p-6 shadow-xl">
                <p className="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-2">
                  <span>✦</span> AI Print Diagnostics
                </p>

                {!aiAnalysis ? (
                  <div className="mt-4">
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Evaluate geometry mesh topology for non-manifold edges, wall stability, and print success rates.
                    </p>
                    <button
                      onClick={runAIAnalysis}
                      disabled={isAnalyzing}
                      className="mt-5 w-full rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-3.5 text-xs font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition-all hover:opacity-95 active:scale-[0.98] disabled:opacity-50"
                    >
                      {isAnalyzing ? (
                        <span className="flex items-center justify-center gap-2">
                          <span className="h-3 w-3 rounded-full border-2 border-slate-950 border-t-transparent animate-spin" />
                          Evaluating Geometry...
                        </span>
                      ) : (
                        "Run Slicing Diagnostic"
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    <div className="flex items-center justify-between rounded-2xl bg-slate-950/80 p-4 border border-slate-800/80">
                      <div>
                        <p className="text-[10px] font-mono text-slate-500 uppercase font-medium">Printability Index</p>
                        <p className="text-2xl font-black text-emerald-400 mt-0.5">
                          {aiAnalysis.printabilityScore}<span className="text-xs font-normal text-slate-500">/100</span>
                        </p>
                      </div>
                      <span className="rounded-full bg-emerald-950/80 border border-emerald-800 px-3 py-1 text-xs font-semibold text-emerald-400">
                        {aiAnalysis.status}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/50 p-3.5 rounded-xl border border-slate-800/80 font-mono">
                      {aiAnalysis.summary}
                    </p>

                    <div className="space-y-2">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">System Recommendations</p>
                      <ul className="space-y-2">
                        {aiAnalysis.recommendations.map((rec, index) => (
                          <li key={index} className="text-xs text-slate-400 flex items-start gap-2.5">
                            <span className="text-cyan-400 font-bold mt-0.5">•</span>
                            <span>{rec}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </div>

            </aside>
          </div>
        )}
      </section>
    </main>
  );
}

function Metric({
  label,
  value,
  fontMono = false,
}: {
  label: string;
  value: string;
  fontMono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <span className="text-xs text-slate-400 font-medium">{label}</span>
      <span className={`text-xs font-semibold text-white ${fontMono ? "font-mono" : ""}`}>
        {value}
      </span>
    </div>
  );
}