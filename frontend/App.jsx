import { getMetadata } from '../backend/config/api.js';
import * as apiDocs from '../backend/docs/API-DOCUMENTATION.md';

export default function App() {
  const appTitle = "WebCompras - Portal de Compras Electrónicas";
  
  // Get metadata using forward slashes
  const metadataPath = 'metadata.json';
  const facturasSectionPath = 'backend/docs/Facturas.md';
  
  // Retrieve metadata from the API
  async function fetchMetadata() {
    try {
      console.log(`Fetching metadata from: ${metadataPath}`);
      const result = await getMetadata(metadataPath);
      return result;
    } catch (error) {
      console.error('Error fetching metadata:', error);
      return null;
    }
  }
  
  // Retrieve Facturas section using forward slashes
  async function fetchFacturas() {
    try {
      console.log(`Fetching Facturas documentation from: ${facturasSectionPath}`);
      const result = await getMetadata(facturasSectionPath);
      return result;
    } catch (error) {
      console.error('Error fetching Facturas:', error);
      return null;
    }
  }
  
  // Load data on component mount
  useEffect(() => {
    fetchMetadata();
    fetchFacturas();
  }, []);
  
  return (
    <div className="App">
      <header>
        <h1>{appTitle}</h1>
      </header>
      
      <main>
        {/* Metadata Display */}
        {fetchMetadata().then(data => {
          if (data) {
            console.log('Metadata loaded successfully:', JSON.stringify(data, null, 2));
          }
        })}
        
        {/* Facturas Section */}
        {fetchFacturas().then(data => {
          if (data && data.content) {
            console.log('Facturas documentation loaded successfully:');
            console.log(JSON.stringify(data.content, null, 2));
            
            return (
              <section className="facturas-section">
                <h2>Documentación de Facturas</h2>
                <p>{data.content}</p>
              </section>
            );
          }
        })}
        
        <footer>
          <p>© 2024 WebCompras - Todos los derechos reservados.</p>
        </footer>
      </main>
    </div>
  );
}
