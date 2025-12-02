import React, { useEffect, useState } from 'react';
import { View, Text, Dimensions, StyleSheet, Alert, TouchableOpacity, Modal, ScrollView } from 'react-native';
import { WebView } from 'react-native-webview';
import { Client } from 'paho-mqtt';
import * as Location from 'expo-location';

const BROKER = 'ws://192.168.1.137:9001';
const BROKER_HOST = '192.168.1.137';
const BROKER_PORT = 9001;
const BROKER_PATH = '/mqtt';
const TOPIC_POSICION = 'paquetes/posicion';
const TOPIC_RUTA = 'paquetes/ruta';

const ALBERGUES = [
  { id: 1, nombre: 'Albergue Tecnologico', lat: 20.375264824639682, lng: -99.9821426911384 },
  { id: 2, nombre: 'Albergue Centro', lat: 20.389435943663447, lng: -99.99691605876397 },
  { id: 3, nombre: 'Albergue Oriente', lat: 20.377792279886116, lng: -99.95405809531806 }
];

export default function App() {
  const [coords, setCoords] = useState(null);
  const [albergueSeleccionado, setAlbergueSeleccionado] = useState(null);
  const [repartidorCoords, setRepartidorCoords] = useState(null);
  const [repartidorNombre, setRepartidorNombre] = useState('Repartidor');
  const [eta, setEta] = useState(null);
  const [ruta, setRuta] = useState(null);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [mqttClient, setMqttClient] = useState(null);
  const [mqttConnected, setMqttConnected] = useState(false);
  const [viajeActivo, setViajeActivo] = useState(false);

  // HTML del mapa con Leaflet
  const mapaHTML = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <link rel="stylesheet" href="https://unpkg.com/leaflet-routing-machine@3.2.12/dist/leaflet-routing-machine.css" />
        <script src="https://unpkg.com/leaflet-routing-machine@3.2.12/dist/leaflet-routing-machine.js"></script>
      </head>
      <body style="margin:0; font-family: Arial, sans-serif;">
        <div id="map" style="width:100%;height:100vh;"></div>
        <script>
          // Usar ubicación por defecto si no está disponible
          var defaultLat = 20.38;
          var defaultLng = -99.97;
          var albergueMarker = null;
          
          var map = L.map('map').setView([defaultLat, defaultLng], 14);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '© OpenStreetMap contributors'
          }).addTo(map);
          
          var markerRepartidor = null;
          var rutaPolyline = null;
          
          window.setAlbergue = function(lat, lng) {
            if (albergueMarker) {
              map.removeLayer(albergueMarker);
            }
            albergueMarker = L.marker([lat, lng], {
              title: 'Albergue'
            }).addTo(map).bindPopup('📍 Albergue');
            map.setView([lat, lng], 14);
          };
          
          window.updatePosicion = function(data) {
            if (markerRepartidor) {
              markerRepartidor.setLatLng([data.latitude, data.longitude]);
              map.panTo([data.latitude, data.longitude]);
            } else {
              markerRepartidor = L.marker([data.latitude, data.longitude], {
                title: 'Repartidor'
              }).addTo(map).bindPopup('🚗 Repartidor');
              // Centrar mapa en el repartidor la primera vez
              map.setView([data.latitude, data.longitude], 15);
            }
          };
          
          window.updateRuta = function(rutaCoords, eta) {
            console.log('updateRuta llamado con:', rutaCoords.length, 'coordenadas');
            console.log('Primeras 3 coordenadas:', rutaCoords.slice(0, 3));
            
            if (rutaPolyline) map.removeLayer(rutaPolyline);
            
            // Validar que tenemos coordenadas válidas
            if (!rutaCoords || rutaCoords.length === 0) {
              console.error('Ruta vacía');
              return;
            }
            
            rutaPolyline = L.polyline(rutaCoords, {
              color: '#2196F3',
              weight: 4,
              opacity: 0.8,
              dashArray: '5, 5'
            }).addTo(map);
            
            // Obtener los bounds de la ruta
            var bounds = rutaPolyline.getBounds();
            console.log('Bounds de la ruta:', bounds);
            
            // Ajustar el mapa para ver toda la ruta
            map.fitBounds(bounds, { padding: [50, 50] });
          };
        </script>
      </body>
    </html>
  `;

  const obtenerUbicacionActual = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permiso denegado', 'Se necesita permiso de ubicación');
      return;
    }
    
    try {
      const location = await Location.getCurrentPositionAsync({});
      setCoords(location.coords);
      setAlbergueSeleccionado({
        nombre: 'Mi Ubicación',
        lat: location.coords.latitude,
        lng: location.coords.longitude
      });
      setViajeActivo(true);
    } catch (err) {
      console.error('Error obteniendo ubicación:', err);
      Alert.alert('Error', 'No se pudo obtener la ubicación');
    }
  };

  const seleccionarAlbergue = (albergue) => {
    setCoords({ latitude: albergue.lat, longitude: albergue.lng });
    setAlbergueSeleccionado(albergue);
    setViajeActivo(true);
  };

  useEffect(() => {
    if (!viajeActivo) return;

    // Conectar a MQTT solo la primera vez
    const client = new Client(BROKER_HOST, BROKER_PORT, BROKER_PATH, 'albergue-' + Math.random());
    
    // Configurar handler ANTES de conectar
    client.onMessageArrived = (message) => {
      console.log('📨 Mensaje MQTT recibido en tema:', message.destinationName);
      try {
        const data = JSON.parse(message.payloadString);
        console.log('Contenido:', data);
        
        if (message.destinationName === TOPIC_POSICION) {
          // Recibir posición del repartidor
          console.log('✅ Posición del repartidor recibida:', data);
          setRepartidorCoords(data);
          setLastUpdate(new Date().toLocaleTimeString());
          
          // Calcular ETA y ruta - pasar el cliente MQTT
          calcularETAYRuta(data, client);
        }
      } catch (err) {
        console.error('Error procesando mensaje:', err);
      }
    };
    
    client.connect({
      useSSL: false,
      onSuccess: () => {
        console.log('✅ Albergue conectado a MQTT en:', BROKER);
        client.subscribe(TOPIC_POSICION);
        setMqttClient(client);
        setMqttConnected(true);
        console.log('✅ Suscrito a tema:', TOPIC_POSICION);
      },
      onFailure: (e) => {
        console.error('❌ Error conectando a MQTT:', e);
        console.error('Broker:', BROKER);
        setMqttConnected(false);
        Alert.alert('Error MQTT', 'No se pudo conectar al broker MQTT: ' + BROKER);
      }
    });

    return () => {
      if (client && client.isConnected()) {
        console.log('🔌 Desconectando MQTT...');
        client.disconnect();
      }
    };
  }, [viajeActivo]);

  const calcularETAYRuta = async (posRepartidor, clientMqtt) => {
    try {
      // Destino del albergue
      const destino = { lat: coords.latitude, lng: coords.longitude };
      const origen = { lat: posRepartidor.latitude, lng: posRepartidor.longitude };
      
      console.log('🗺️ Calculando ruta simplificada');
      console.log('Origen (Repartidor):', origen);
      console.log('Destino (Albergue):', destino);
      
      // Crear una ruta simplificada: línea recta entre origen y destino
      // Calcular ETA de forma simplificada (aprox 1 minuto por km)
      const latDiff = destino.lat - origen.lat;
      const lngDiff = destino.lng - origen.lng;
      const distancia = Math.sqrt(latDiff * latDiff + lngDiff * lngDiff) * 111; // Aprox km
      const minutos = Math.ceil(distancia / 0.8); // Aproximadamente 50 km/h
      
      console.log('📋 Distancia calculada:', distancia.toFixed(2), 'km');
      console.log('⏱️ ETA estimado:', minutos, 'minutos');
      
      setEta(minutos);
      
      // Crear una ruta con varios puntos interpolados entre origen y destino
      const rutaCoords = [];
      const numPuntos = Math.min(50, Math.max(10, Math.floor(distancia / 0.5))); // 10-50 puntos según distancia
      
      for (let i = 0; i <= numPuntos; i++) {
        const t = i / numPuntos;
        const lat = origen.lat + (destino.lat - origen.lat) * t;
        const lng = origen.lng + (destino.lng - origen.lng) * t;
        rutaCoords.push([lat, lng]);
      }
      
      console.log('✅ Ruta interpolada con', rutaCoords.length, 'puntos');
      console.log('Primer punto:', rutaCoords[0]);
      console.log('Último punto:', rutaCoords[rutaCoords.length - 1]);
      
      setRuta(rutaCoords);
      
      // Enviar ruta al repartidor
      if (clientMqtt && clientMqtt.isConnected()) {
        const mensaje = {
          ruta: rutaCoords,
          destino: {
            lat: destino.lat,
            lng: destino.lng
          },
          eta: minutos
        };
        console.log('Mensaje MQTT a enviar:', {
          rutaPuntos: rutaCoords.length,
          destino: mensaje.destino,
          eta: minutos
        });
        try {
          const mensajeStr = JSON.stringify(mensaje);
          console.log('Tamaño del mensaje MQTT:', mensajeStr.length, 'bytes');
          const message = new (require('paho-mqtt')).Message(mensajeStr);
          message.destinationName = TOPIC_RUTA;
          clientMqtt.send(message);
          console.log('✅ 📤 Ruta simplificada enviada al repartidor');
        } catch (sendErr) {
          console.error('❌ Error enviando mensaje MQTT:', sendErr);
        }
      } else {
        console.warn('⚠️ MQTT no conectado', { 
          clientMqtt: !!clientMqtt,
          isConnected: clientMqtt?.isConnected?.()
        });
      }
      
    } catch (err) {
      console.error('❌ Error calculando ETA:', err?.message || err);
    }
  };

  const refWebView = React.useRef();

  // Actualizar marcador del albergue en el mapa
  useEffect(() => {
    if (refWebView.current && albergueSeleccionado) {
      const script = `window.setAlbergue(${albergueSeleccionado.lat}, ${albergueSeleccionado.lng});`;
      console.log('📍 Actualizando marcador del albergue:', albergueSeleccionado);
      refWebView.current.injectJavaScript(script);
    } else {
      console.warn('⚠️ No se pudo actualizar marcador:', { 
        refWebView: !!refWebView.current,
        albergueSeleccionado: !!albergueSeleccionado
      });
    }
  }, [albergueSeleccionado]);

  // Actualizar mapa cuando hay cambios de ruta o posición
  useEffect(() => {
    // El polyline solo se muestra en app-repartidor, no aquí
    if (refWebView.current && ruta) {
      console.log('✅ Ruta calculada y enviada al repartidor (no se muestra localmente)');
    }
  }, [ruta, eta]);

  useEffect(() => {
    if (refWebView.current && repartidorCoords) {
      const script = `window.updatePosicion(${JSON.stringify(repartidorCoords)});`;
      refWebView.current.injectJavaScript(script);
    }
  }, [repartidorCoords]);

  return (
    <View style={{ flex: 1 }}>
      {!viajeActivo ? (
        // MENÚ PRINCIPAL
        <View style={styles.menuContainer}>
          <Text style={styles.menuTitle}>📍 Selecciona Albergue</Text>
          
          <ScrollView style={{ flex: 1 }}>
            {ALBERGUES.map((albergue) => (
              <TouchableOpacity
                key={albergue.id}
                style={styles.albergueButton}
                onPress={() => seleccionarAlbergue(albergue)}
              >
                <Text style={styles.albergueButtonText}>{albergue.nombre}</Text>
                <Text style={styles.albergueCoords}>
                  ({albergue.lat.toFixed(4)}, {albergue.lng.toFixed(4)})
                </Text>
              </TouchableOpacity>
            ))}
            
            <TouchableOpacity
              style={[styles.albergueButton, styles.ubicacionButton]}
              onPress={obtenerUbicacionActual}
            >
              <Text style={styles.albergueButtonText}>📌 Mi Ubicación Actual</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      ) : (
        // MAPA CON MODAL INFERIOR
        <View style={{ flex: 1 }}>
          <WebView
            ref={refWebView}
            originWhitelist={['*']}
            source={{ html: mapaHTML }}
            javaScriptEnabled={true}
            onLoad={() => {
              console.log('✅ WebView cargado');
              // Actualizar albergue cuando WebView esté listo
              if (albergueSeleccionado) {
                const script = `window.setAlbergue(${albergueSeleccionado.lat}, ${albergueSeleccionado.lng});`;
                setTimeout(() => refWebView.current?.injectJavaScript(script), 100);
              }
            }}
          />
          
          {/* Modal de información en la parte inferior - pantalla completa */}
          <View style={styles.modalOverlay}>
            <View style={styles.modalContainer}>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={() => setViajeActivo(false)}
              >
                <Text style={styles.closeButtonText}>✕ Cerrar</Text>
              </TouchableOpacity>

              <ScrollView style={styles.modalContent}>
                {/* Estado de Conexión MQTT */}
                <View style={styles.modalSection}>
                  <Text style={[styles.modalText, { fontWeight: 'bold' }]}>
                    Estado MQTT: {mqttConnected ? '✅ Conectado' : '❌ Desconectado'}
                  </Text>
                </View>

                <View style={styles.divider} />

                {/* Información del Albergue */}
                <View style={styles.modalSection}>
                  <Text style={styles.modalTitle}>📍 {albergueSeleccionado?.nombre || 'Albergue'}</Text>
                  <Text style={styles.modalText}>
                    Lat: {albergueSeleccionado?.lat.toFixed(6)}
                  </Text>
                  <Text style={styles.modalText}>
                    Lon: {albergueSeleccionado?.lng.toFixed(6)}
                  </Text>
                </View>

                <View style={styles.divider} />

                {/* Información del Repartidor */}
                {repartidorCoords ? (
                  <View style={styles.modalSection}>
                    <Text style={styles.modalTitle}>🚗 Repartidor</Text>
                    <Text style={styles.modalText}>
                      Nombre: {repartidorNombre}
                    </Text>
                    <Text style={styles.modalText}>
                      Lat: {repartidorCoords.latitude.toFixed(6)}
                    </Text>
                    <Text style={styles.modalText}>
                      Lon: {repartidorCoords.longitude.toFixed(6)}
                    </Text>
                    {eta && (
                      <Text style={styles.etaModalText}>
                        ⏱️ ETA: {eta} minutos
                      </Text>
                    )}
                    <Text style={styles.timeText}>
                      Actualizado: {lastUpdate || 'Esperando...'}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.modalSection}>
                    <Text style={styles.waitingText}>Esperando ubicación del repartidor...</Text>
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Menú Principal
  menuContainer: {
    flex: 1,
    backgroundColor: '#f5f5f5',
    paddingTop: 20,
  },
  menuTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#333',
    textAlign: 'center',
    marginVertical: 20,
  },
  albergueButton: {
    backgroundColor: '#fff',
    marginHorizontal: 15,
    marginVertical: 10,
    padding: 15,
    borderRadius: 10,
    borderLeftWidth: 4,
    borderLeftColor: '#3498db',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 3.84,
    elevation: 5,
  },
  ubicacionButton: {
    borderLeftColor: '#27ae60',
  },
  albergueButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#333',
  },
  albergueCoords: {
    fontSize: 12,
    color: '#666',
    marginTop: 5,
  },

  // Modal
  modalOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 15,
    paddingBottom: 20,
    maxHeight: '50%',
    minHeight: '30%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.15,
    shadowRadius: 5,
    elevation: 10,
  },
  modalContainer: {
    flex: 1,
  },
  modalContent: {
    flex: 1,
    marginBottom: 10,
  },
  closeButton: {
    alignSelf: 'flex-end',
    paddingHorizontal: 15,
    paddingVertical: 8,
    backgroundColor: '#e74c3c',
    borderRadius: 20,
    marginBottom: 15,
  },
  closeButtonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 14,
  },
  modalSection: {
    marginVertical: 10,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 10,
  },
  modalText: {
    fontSize: 14,
    color: '#666',
    marginVertical: 3,
    marginLeft: 10,
  },
  etaModalText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#27ae60',
    marginVertical: 10,
    marginLeft: 10,
  },
  timeText: {
    fontSize: 12,
    color: '#999',
    marginTop: 8,
    marginLeft: 10,
  },
  waitingText: {
    fontSize: 14,
    color: '#999',
    fontStyle: 'italic',
  },
  divider: {
    height: 1,
    backgroundColor: '#eee',
    marginVertical: 10,
  },

  // Antiguo (para compatibilidad)
  infoBox: {
    position: 'absolute',
    top: 40,
    right: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    padding: 12,
    borderRadius: 10,
    elevation: 8,
    maxWidth: 250
  },
  titulo: {
    fontWeight: 'bold',
    fontSize: 13,
    marginTop: 8,
    marginBottom: 4,
    color: '#333'
  },
  texto: {
    fontSize: 11,
    color: '#666',
    marginBottom: 2
  },
  etaText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#2196F3',
    marginTop: 8,
    textAlign: 'center'
  }
});
