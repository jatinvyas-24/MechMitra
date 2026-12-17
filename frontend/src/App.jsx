import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/useAuth";
import About from "./pages/About";
import Contact from "./pages/Contact";
import Features from "./pages/Features";
import Home from "./pages/Home";
import ForgotPassword from "./pages/ForgotPassword";
import VerifyEmail from "./pages/VerifyEmail";
import Login from "./pages/Login";
import MechanicDashboard from "./pages/MechanicDashboard";
import MechanicSignup from "./pages/MechanicSignup";
import MyProfile from "./pages/MyProfile";
import Request from "./pages/Request";
import BatteryAssistance from "./components/BatteryAssistance";
import BikeRepair from "./components/BikeRepair";
import CarRepair from "./components/CarRepair";
import EngineRepair from "./components/EngineRepair";
import TyreRepair from "./components/TyreRepair";


function App() {
  const { user, isRestoring } = useAuth();

  if (isRestoring) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#eef4f8] text-sm font-semibold text-[#103a5a]">
        <p role="status">Loading MechMitra…</p>
      </main>
    );
  }

  if (user?.mechanicProfile) {
    return (
      <Routes>
        <Route path="/mechanic/dashboard" element={<MechanicDashboard />} />
        <Route path="*" element={<Navigate to="/mechanic/dashboard" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/request" element={<Request key={user?.id ?? "guest"} />} />
      <Route path="/about" element={<About />} />
      <Route path="/features" element={<Features />} />
      <Route path="/contact" element={<Contact />} />
      <Route path="/login" element={<Login mode="login" />} />
      <Route path="/register" element={<Login mode="signup" />} />
      <Route path="/mechanic/login" element={<Login mode="mechanic-login" />} />
      <Route path="/mechanic/signup" element={<MechanicSignup />} />
      <Route path="/mechanic/dashboard" element={<Navigate to={user ? "/" : "/mechanic/login"} replace />} />
      <Route path="/profile" element={<MyProfile />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/services/battery-assistance" element={<BatteryAssistance />} />
      <Route path="/services/bike-repair" element={<BikeRepair />} />
      <Route path="/services/car-repair" element={<CarRepair />} />
      <Route path="/services/engine-repair" element={<EngineRepair />} />
      <Route path="/services/tyre-repair" element={<TyreRepair />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default App;
