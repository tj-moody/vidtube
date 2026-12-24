import Watch from "./Watch";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Home from "./Home.tsx";
import "./App.css";

function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/watch" element={<Watch />} />
                <Route index element={<Home />} />
            </Routes>
        </BrowserRouter>
    );
}

export default App;
