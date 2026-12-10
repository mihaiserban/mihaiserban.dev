import React from "react";
import { ArrowLeft } from "react-feather";
import SEO from "../components/SEO";
import ThemeTogglerComponent from "../components/themeToggler";
import HydroSim from "../components/HydroSim";
import "../styles/scss/components/hydro-sim.scss";

const HydronicSimulatorPage = () => (
  <>
    <SEO
      title="Hydronic System Simulator - Mihai Serban"
      description="Draw a heating and hot-water system (heat pump, underfloor loops, cylinders, pumps, valves, filters, fittings) and watch flow, pressure and temperature respond as you change it."
      pathname="/hydronic-simulator"
    />
    <div className="hydro-standalone">
      <div className="hydro-header">
        <a href="/" className="hydro-back">
          <ArrowLeft size={20} />
          <span>mihaiserban.dev</span>
        </a>
        <h1 className="hydro-title">Simulator instalații termice</h1>
        <div className="hydro-header-actions">
          <ThemeTogglerComponent />
        </div>
      </div>
      <HydroSim />
    </div>
  </>
);

export default HydronicSimulatorPage;
