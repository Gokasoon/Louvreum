"""
Build a curated, verified dataset of Louvre artworks for Louvreum
directly from official https://collections.louvre.fr/ JSON notices.

Uses polite rate-limiting + sitemap ARK discovery so it never triggers HTTP 429.

Usage:
    python scripts/build_dataset.py

Outputs:
    data/artworks.json
    data/artworks.js   (window.LOUVRE_ARTWORKS = ... for zero-CORS file:// & static hosting)
"""

import concurrent.futures
import json
import os
import random
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter, defaultdict

UA = "LouvreumEducationalApp/1.0"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")

# Polite global token-bucket rate limiter (~10 req/sec)
_rate_lock = threading.Lock()
_next_allowed = 0.0
MIN_INTERVAL = 0.095  # ~10.5 req/s max


def polite_wait():
    global _next_allowed
    with _rate_lock:
        now = time.monotonic()
        if now < _next_allowed:
            wait = _next_allowed - now
            _next_allowed += MIN_INTERVAL
        else:
            wait = 0.0
            _next_allowed = now + MIN_INTERVAL
    if wait > 0:
        time.sleep(wait)


def http_get_text(url: str, retries: int = 3, timeout: int = 15):
    for attempt in range(retries):
        polite_wait()
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "ignore")
        except urllib.error.HTTPError as e:
            if e.code == 429:
                backoff = 2.0 * (attempt + 1) + random.uniform(0.2, 0.8)
                time.sleep(backoff)
                continue
            if e.code in (404, 410):
                return None
            time.sleep(0.5)
        except Exception:
            time.sleep(0.5)
    return None


def fetch_json(ark: str):
    txt = http_get_text(f"https://collections.louvre.fr/ark:/53355/{ark}.json", retries=3, timeout=12)
    if not txt:
        return None
    try:
        return json.loads(txt)
    except Exception:
        return None


def head_ok(url: str, retries: int = 3) -> bool:
    for attempt in range(retries):
        polite_wait()
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                ctype = r.headers.get("Content-Type", "")
                return r.status == 200 and ctype.startswith("image/")
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(2.0 * (attempt + 1))
                continue
            return False
        except Exception:
            time.sleep(0.5)
    return False


# Hand-picked iconic Louvre masterpieces (easy/medium gems mixed into daily games)
SEED_ARKS = [
    ("cl010062370", "Florence, Italie", 43.77, 11.26),          # La Joconde
    ("cl010277627", "Milos, Grèce", 36.72, 24.43),              # Vénus de Milo
    ("cl010174436", "Babylone, Irak", 32.54, 44.42),            # Code de Hammurabi
    ("cl010010060", "Saqqarah, Égypte", 29.87, 31.22),          # Statue égyptienne (Ancien Empire)
    ("cl010010062", "Tanis, Égypte", 30.98, 31.88),             # Grand Sphinx de Tanis
    ("cl010170853", "Suse, Iran", 32.19, 48.24),                # Frise des archers
    ("cl010122557", "Khorsabad, Irak", 36.51, 43.23),           # Relief mural de Khorsabad
    ("cl010119651", "Girsu (Tello), Irak", 31.56, 46.18),       # Statue de Gudéa
    ("cl010065747", "Paris, France", 48.86, 2.35),              # Jeanne d'Arc au sacre (Ingres)
    ("cl010059198", "Paris, France", 48.86, 2.35),              # Officier de chasseurs à cheval (Géricault)
    ("cl010298046", "Cerveteri, Italie", 41.99, 12.10),         # Sarcophage des Époux
    ("cl010065757", "Paris, France", 48.86, 2.35),              # La Mort de Sardanapale (Delacroix)
    ("cl010064918", "Delft, Pays-Bas", 52.01, 4.36),            # La Dentellière (Vermeer)
    ("cl010064324", "Delft, Pays-Bas", 52.01, 4.36),            # L'Astronome (Vermeer)
    ("cl010091975", "Rome, Italie", 41.90, 12.50),              # L'Amour et Psyché debout (Canova)
    ("cl010091176", "Rome, Italie", 41.90, 12.50),              # Zéphyr enlevant Psyché
    ("cl010028871", "Dendérah, Égypte", 26.14, 32.67),          # Zodiaque de Dendéra
    ("cl010065566", "Rome, Italie", 41.90, 12.50),              # La Grande Odalisque
    ("cl010066276", "Lunéville, France", 48.59, 6.50),          # Le Tricheur à l'as de carreau
    ("cl010276879", "Athènes, Grèce", 37.98, 23.73),            # Cavalier Rampin
]

# Sitemaps covering all 8 departments (verified in sitemap index)
SITEMAP_INDICES = [0, 1, 2, 3, 8, 9, 10, 11, 17, 18, 19, 20, 25]

# Department buckets by ARK numeric range: (key, dept_substring, ranges, total_target)
DEPT_CONFIGS = [
    ("egypte", "Antiquités égyptiennes", [(5000, 36000), (75000, 88000), (336000, 345000)], 140),
    ("orient", "Antiquités orientales", [(119000, 185000), (240000, 249999)], 145),
    ("grece_rome", "Antiquités grecques", [(250000, 309000)], 155),
    ("islam", "Arts de l'Islam", [(315000, 335000)], 145),
    ("byzance", "Byzance", [(100, 4999), (42000, 52999)], 65),
    ("peintures", "Peintures", [(53000, 68500)], 155),
    ("sculptures", "Sculptures", [(89000, 96999)], 95),
    ("objets", "Objets d'art", [(97000, 118500)], 125),
]

DEPT_SHORT = {
    "Département des Antiquités égyptiennes": "Antiquités égyptiennes",
    "Département des Antiquités orientales": "Antiquités orientales",
    "Département des Antiquités grecques, étrusques et romaines": "Antiquités grecques, étrusques et romaines",
    "Département des Arts de l'Islam": "Arts de l'Islam",
    "Département des Arts de Byzance et des chrétientés en Orient": "Arts de Byzance et chrétientés en Orient",
    "Département des Peintures": "Peintures",
    "Département des Sculptures du Moyen Age, de la Renaissance et des temps modernes": "Sculptures",
    "Département des Objets d'art du Moyen Age, de la Renaissance et des temps modernes": "Objets d'art",
}

GAZETTEER_LIST = [
    # --- FRANCE ---
    ("paris", "Paris, France", 48.86, 2.35),
    ("versailles", "Versailles, France", 48.80, 2.13),
    ("sevres", "Sèvres, France", 48.82, 2.21),
    ("saint-cloud", "Saint-Cloud, France", 48.84, 2.22),
    ("saint-denis", "Saint-Denis, France", 48.94, 2.36),
    ("fontainebleau", "Fontainebleau, France", 48.40, 2.70),
    ("limoges", "Limoges, France", 45.83, 1.26),
    ("lyon", "Lyon, France", 45.76, 4.84),
    ("rouen", "Rouen, France", 49.44, 1.10),
    ("blois", "Blois, France", 47.59, 1.33),
    ("tours", "Tours, France", 47.39, 0.69),
    ("strasbourg", "Strasbourg, France", 48.58, 7.75),
    ("nancy", "Nancy, France", 48.69, 6.18),
    ("luneville", "Lunéville, France", 48.59, 6.50),
    ("dijon", "Dijon, France", 47.32, 5.04),
    ("avignon", "Avignon, France", 43.95, 4.81),
    ("marseille", "Marseille, France", 43.30, 5.37),
    ("toulouse", "Toulouse, France", 43.60, 1.44),
    ("bordeaux", "Bordeaux, France", 44.84, -0.58),
    ("orleans", "Orléans, France", 47.90, 1.91),
    ("reims", "Reims, France", 49.26, 4.03),
    ("amiens", "Amiens, France", 49.89, 2.30),
    ("lille", "Lille, France", 50.63, 3.06),
    ("nevers", "Nevers, France", 46.99, 3.16),
    ("moustiers", "Moustiers-Sainte-Marie, France", 43.85, 6.22),
    ("chantilly", "Chantilly, France", 49.19, 2.47),
    ("vincennes", "Vincennes, France", 48.85, 2.44),
    ("beauvais", "Beauvais, France", 49.43, 2.08),
    ("aubusson", "Aubusson, France", 45.96, 2.17),
    ("bourgogne", "Bourgogne, France", 47.05, 4.38),
    ("normandie", "Normandie, France", 49.18, -0.37),
    ("provence", "Provence, France", 43.95, 5.45),
    ("lorraine", "Lorraine, France", 48.69, 6.18),
    ("alsace", "Alsace, France", 48.32, 7.45),
    ("champagne", "Champagne, France", 49.05, 4.03),
    ("ile-de-france", "Île-de-France, France", 48.86, 2.35),
    ("gaule", "Gaule (France)", 46.60, 2.50),

    # --- ITALIE ---
    ("venise", "Venise, Italie", 45.44, 12.33),
    ("florence", "Florence, Italie", 43.77, 11.26),
    ("vinci", "Florence, Italie", 43.77, 11.26),
    ("rome", "Rome, Italie", 41.90, 12.50),
    ("milan", "Milan, Italie", 45.46, 9.19),
    ("naples", "Naples, Italie", 40.85, 14.27),
    ("bologne", "Bologne, Italie", 44.49, 11.34),
    ("sienne", "Sienne, Italie", 43.32, 11.33),
    ("urbino", "Urbino, Italie", 43.73, 12.64),
    ("urbin", "Urbino, Italie", 43.73, 12.64),
    ("faenza", "Faenza, Italie", 44.29, 11.88),
    ("deruta", "Deruta, Italie", 42.98, 12.42),
    ("gubbio", "Gubbio, Italie", 43.35, 12.58),
    ("castel durante", "Castel Durante, Italie", 43.67, 12.52),
    ("parme", "Parme, Italie", 44.80, 10.33),
    ("ferrare", "Ferrare, Italie", 44.84, 11.62),
    ("mantoue", "Mantoue, Italie", 45.16, 10.79),
    ("verone", "Vérone, Italie", 45.44, 10.99),
    ("padoue", "Padoue, Italie", 45.41, 11.88),
    ("genes", "Gênes, Italie", 44.41, 8.93),
    ("turin", "Turin, Italie", 45.07, 7.69),
    ("pise", "Pise, Italie", 43.72, 10.40),
    ("perouse", "Pérouse, Italie", 43.11, 12.39),
    ("rimini", "Rimini, Italie", 44.06, 12.57),
    ("palerme", "Palerme, Sicile", 38.12, 13.36),
    ("cerveteri", "Cerveteri (Étrurie), Italie", 41.99, 12.10),
    ("caere", "Cerveteri (Caeré), Italie", 41.99, 12.10),
    ("tarquinia", "Tarquinia (Étrurie), Italie", 42.25, 11.76),
    ("vulci", "Vulci (Étrurie), Italie", 42.42, 11.63),
    ("chiusi", "Chiusi (Étrurie), Italie", 43.02, 11.95),
    ("orvieto", "Orvieto, Italie", 42.72, 12.11),
    ("veies", "Véies (Étrurie), Italie", 42.02, 12.40),
    ("pompei", "Pompéi, Italie", 40.75, 14.49),
    ("herculanum", "Herculanum, Italie", 40.81, 14.35),
    ("boscoreale", "Boscoreale, Italie", 40.77, 14.48),
    ("tarente", "Tarente, Italie", 40.47, 17.24),
    ("canosa", "Canosa di Puglia, Italie", 41.22, 16.07),
    ("capoue", "Capoue, Italie", 41.11, 14.21),
    ("cumes", "Cumes, Italie", 40.85, 14.05),
    ("paestum", "Paestum, Italie", 40.42, 15.01),
    ("metaponte", "Métaponte, Italie", 40.38, 16.82),
    ("syracuse", "Syracuse, Sicile", 37.07, 15.29),
    ("agrigente", "Agrigente, Sicile", 37.31, 13.58),
    ("etrurie", "Étrurie, Italie", 42.50, 11.80),
    ("campanie", "Campanie, Italie", 40.90, 14.40),
    ("apulie", "Apulie, Italie", 41.10, 16.40),
    ("pouilles", "Apulie, Italie", 41.10, 16.40),
    ("lucanie", "Lucanie, Italie", 40.50, 16.00),
    ("picenum", "Picenum, Italie", 43.30, 13.50),
    ("latium", "Latium, Italie", 41.80, 12.70),
    ("toscane", "Toscane, Italie", 43.55, 11.25),
    ("lombardie", "Lombardie, Italie", 45.55, 9.65),
    ("venetie", "Vénétie, Italie", 45.44, 12.00),
    ("sicile", "Sicile, Italie", 37.55, 14.15),
    ("sardaigne", "Sardaigne, Italie", 40.05, 9.05),
    ("italie meridionale", "Italie méridionale", 40.60, 15.80),
    ("grande grece", "Grande-Grèce (Italie du Sud)", 40.45, 16.50),

    # --- PAYS-BAS / FLANDRE / BELGIQUE / ALLEMAGNE / EUROPE ---
    ("amsterdam", "Amsterdam, Pays-Bas", 52.37, 4.90),
    ("delft", "Delft, Pays-Bas", 52.01, 4.36),
    ("haarlem", "Haarlem, Pays-Bas", 52.38, 4.64),
    ("leyde", "Leyde, Pays-Bas", 52.16, 4.49),
    ("utrecht", "Utrecht, Pays-Bas", 52.09, 5.12),
    ("dordrecht", "Dordrecht, Pays-Bas", 51.81, 4.67),
    ("la haye", "La Haye, Pays-Bas", 52.07, 4.30),
    ("rotterdam", "Rotterdam, Pays-Bas", 51.92, 4.48),
    ("anvers", "Anvers, Belgique", 51.22, 4.40),
    ("bruges", "Bruges, Belgique", 51.21, 3.22),
    ("bruxelles", "Bruxelles, Belgique", 50.85, 4.35),
    ("gand", "Gand, Belgique", 51.05, 3.72),
    ("tournai", "Tournai, Belgique", 50.61, 3.39),
    ("liege", "Liège, Belgique", 50.63, 5.57),
    ("malines", "Malines, Belgique", 51.03, 4.48),
    ("flandre", "Flandre", 51.05, 3.75),
    ("pays-bas", "Pays-Bas", 52.15, 5.20),
    ("hollande", "Hollande, Pays-Bas", 52.25, 4.70),
    ("nuremberg", "Nuremberg, Allemagne", 49.45, 11.08),
    ("augsbourg", "Augsbourg, Allemagne", 48.37, 10.90),
    ("cologne", "Cologne, Allemagne", 50.94, 6.96),
    ("meissen", "Meissen, Allemagne", 51.16, 13.47),
    ("dresde", "Dresde, Allemagne", 51.05, 13.74),
    ("munich", "Munich, Allemagne", 48.14, 11.58),
    ("berlin", "Berlin, Allemagne", 52.52, 13.40),
    ("francfort", "Francfort, Allemagne", 50.11, 8.68),
    ("hambourg", "Hambourg, Allemagne", 53.55, 9.99),
    ("wittenberg", "Wittenberg, Allemagne", 51.87, 12.65),
    ("saxe", "Saxe, Allemagne", 51.05, 13.40),
    ("baviere", "Bavière, Allemagne", 48.75, 11.45),
    ("rhenanie", "Rhénanie, Allemagne", 50.60, 7.10),
    ("bale", "Bâle, Suisse", 47.56, 7.59),
    ("geneve", "Genève, Suisse", 46.20, 6.14),
    ("zurich", "Zurich, Suisse", 47.37, 8.54),
    ("vienne", "Vienne, Autriche", 48.21, 16.37),
    ("prague", "Prague, Bohême", 50.08, 14.44),
    ("boheme", "Bohême (Tchéquie)", 49.80, 14.80),
    ("londres", "Londres, Royaume-Uni", 51.51, -0.13),
    ("edimbourg", "Édimbourg, Écosse", 55.95, -3.19),
    ("madrid", "Madrid, Espagne", 40.42, -3.70),
    ("seville", "Séville, Espagne", 37.39, -5.98),
    ("tolede", "Tolède, Espagne", 39.86, -4.03),
    ("cordoue", "Cordoue, Espagne", 37.88, -4.78),
    ("madinat al-zahra", "Madinat al-Zahra (Cordoue), Espagne", 37.89, -4.87),
    ("grenade", "Grenade, Espagne", 37.18, -3.60),
    ("valence", "Valence, Espagne", 39.47, -0.38),
    ("manises", "Manises (Valence), Espagne", 39.49, -0.46),
    ("malaga", "Malaga, Espagne", 36.72, -4.42),
    ("barcelone", "Barcelone, Espagne", 41.39, 2.17),
    ("al-andalus", "Al-Andalus, Espagne", 37.50, -4.50),
    ("andalousie", "Andalousie, Espagne", 37.45, -4.60),
    ("lisbonne", "Lisbonne, Portugal", 38.72, -9.14),
    ("moscou", "Moscou, Russie", 55.76, 37.62),

    # --- GRÈCE & ÉGÉE & CHYPRE ---
    ("athenes", "Athènes, Grèce", 37.98, 23.73),
    ("attique", "Attique, Grèce", 38.00, 23.80),
    ("corinthe", "Corinthe, Grèce", 37.91, 22.88),
    ("sparte", "Sparte, Grèce", 37.07, 22.43),
    ("laconie", "Laconie, Grèce", 37.05, 22.50),
    ("argos", "Argos, Grèce", 37.63, 22.73),
    ("mycenes", "Mycènes, Grèce", 37.73, 22.76),
    ("olympie", "Olympie, Grèce", 37.64, 21.63),
    ("delphes", "Delphes, Grèce", 38.48, 22.50),
    ("tanagra", "Tanagra (Béotie), Grèce", 38.32, 23.53),
    ("beotie", "Béotie, Grèce", 38.35, 23.15),
    ("thessalie", "Thessalie, Grèce", 39.60, 22.40),
    ("macedoine", "Macédoine, Grèce", 40.65, 22.90),
    ("thessalonique", "Thessalonique, Grèce", 40.64, 22.94),
    ("peloponnese", "Péloponnèse, Grèce", 37.50, 22.30),
    ("eubee", "Eubée, Grèce", 38.50, 23.90),
    ("eretrie", "Érétrie, Grèce", 38.39, 23.79),
    ("crete", "Crète, Grèce", 35.24, 24.90),
    ("rhodes", "Rhodes, Grèce", 36.43, 28.22),
    ("camiros", "Camiros (Rhodes), Grèce", 36.34, 27.92),
    ("melos", "Milos, Grèce", 36.72, 24.43),
    ("milo", "Milos, Grèce", 36.72, 24.43),
    ("samothrace", "Samothrace, Grèce", 40.48, 25.53),
    ("delos", "Délos, Grèce", 37.40, 25.27),
    ("naxos", "Naxos, Grèce", 37.10, 25.45),
    ("paros", "Paros, Grèce", 37.08, 25.15),
    ("cyclades", "Cyclades, Grèce", 37.10, 25.30),
    ("samos", "Samos, Grèce", 37.75, 26.83),
    ("chios", "Chios, Grèce", 38.37, 26.13),
    ("lesbos", "Lesbos, Grèce", 39.17, 26.35),
    ("thasos", "Thasos, Grèce", 40.70, 24.65),
    ("cos", "Kos, Grèce", 36.85, 27.15),
    ("amorgos", "Amorgos, Grèce", 36.83, 25.90),
    ("corfou", "Corfou, Grèce", 39.62, 19.92),
    ("chypre", "Chypre", 35.05, 33.25),
    ("enkomi", "Enkomi, Chypre", 35.16, 33.89),
    ("amathonte", "Amathonte, Chypre", 34.71, 33.14),
    ("kition", "Kition (Larnaca), Chypre", 34.92, 33.63),
    ("salamine", "Salamine, Chypre", 35.18, 33.90),
    ("idalion", "Idalion, Chypre", 35.01, 33.42),
    ("paphos", "Paphos, Chypre", 34.77, 32.42),

    # --- TURQUIE / ANATOLIE / BYZANCE ---
    ("constantinople", "Constantinople (Istanbul), Turquie", 41.01, 28.98),
    ("istanbul", "Istanbul, Turquie", 41.01, 28.98),
    ("iznik", "Iznik, Turquie", 40.43, 29.72),
    ("kutahya", "Kütahya, Turquie", 39.42, 29.98),
    ("myrina", "Myrina (Éolide), Turquie", 38.84, 26.98),
    ("smyrne", "Smyrne (Izmir), Turquie", 38.42, 27.14),
    ("izmir", "Izmir (Smyrne), Turquie", 38.42, 27.14),
    ("ephese", "Éphèse, Turquie", 37.94, 27.34),
    ("milet", "Milet, Turquie", 37.53, 27.28),
    ("pergame", "Pergame, Turquie", 39.13, 27.18),
    ("tarse", "Tarse, Turquie", 36.92, 34.90),
    ("troie", "Troie, Turquie", 39.96, 26.24),
    ("clazomenes", "Clazomènes (Ionie), Turquie", 38.36, 26.77),
    ("halicarnasse", "Halicarnasse, Turquie", 37.04, 27.43),
    ("konya", "Konya, Turquie", 37.87, 32.48),
    ("cappadoce", "Cappadoce, Turquie", 38.65, 34.83),
    ("cilicie", "Cilicie, Turquie", 36.95, 34.90),
    ("ionie", "Ionie, Turquie", 38.10, 27.20),
    ("lydie", "Lydie, Turquie", 38.50, 28.10),
    ("phrygie", "Phrygie, Turquie", 39.10, 30.80),
    ("carie", "Carie, Turquie", 37.30, 28.20),
    ("lycie", "Lycie, Turquie", 36.45, 29.60),
    ("anatolie", "Anatolie, Turquie", 39.00, 33.50),
    ("asie mineure", "Asie Mineure (Turquie)", 38.80, 31.00),
    ("empire ottoman", "Empire ottoman (Turquie)", 40.50, 29.50),
    ("turquie", "Turquie", 39.20, 33.00),

    # --- ÉGYPTE ---
    ("thebes", "Thèbes (Louxor), Égypte", 25.72, 32.64),
    ("louxor", "Louxor (Thèbes), Égypte", 25.70, 32.64),
    ("karnak", "Karnak (Thèbes), Égypte", 25.72, 32.66),
    ("deir el-medineh", "Deir el-Médineh (Thèbes), Égypte", 25.73, 32.60),
    ("deir el-medina", "Deir el-Médineh (Thèbes), Égypte", 25.73, 32.60),
    ("medamoud", "Médamoud, Égypte", 25.73, 32.71),
    ("tod", "Tôd, Égypte", 25.58, 32.53),
    ("dendera", "Dendérah, Égypte", 26.14, 32.67),
    ("abydos", "Abydos, Égypte", 26.18, 31.92),
    ("saqqara", "Saqqarah, Égypte", 29.87, 31.22),
    ("sakkarah", "Saqqarah, Égypte", 29.87, 31.22),
    ("serapeum", "Saqqarah (Sérapéum), Égypte", 29.87, 31.21),
    ("memphis", "Memphis, Égypte", 29.85, 31.25),
    ("gizeh", "Gizeh, Égypte", 29.98, 31.13),
    ("giza", "Gizeh, Égypte", 29.98, 31.13),
    ("abou roach", "Abou Roach, Égypte", 30.03, 31.07),
    ("tanis", "Tanis, Égypte", 30.98, 31.88),
    ("bubastis", "Bubastis, Égypte", 30.57, 31.51),
    ("heliopolis", "Héliopolis, Égypte", 30.13, 31.31),
    ("amarna", "Tell el-Amarna, Égypte", 27.65, 30.90),
    ("antinoe", "Antinoé, Égypte", 27.81, 30.88),
    ("baouit", "Baouît, Égypte", 27.58, 30.77),
    ("assiout", "Assiout, Égypte", 27.18, 31.18),
    ("zaouiyet el-mayetin", "Moyenne-Égypte, Égypte", 28.05, 30.83),
    ("fayoum", "Fayoum, Égypte", 29.31, 30.84),
    ("alexandrie", "Alexandrie, Égypte", 31.20, 29.92),
    ("fostat", "Fostat (Le Caire), Égypte", 30.00, 31.23),
    ("le caire", "Le Caire, Égypte", 30.04, 31.24),
    ("caire", "Le Caire, Égypte", 30.04, 31.24),
    ("elephantine", "Éléphantine (Assouan), Égypte", 24.09, 32.89),
    ("assouan", "Assouan, Égypte", 24.09, 32.90),
    ("edfou", "Edfou, Égypte", 24.98, 32.87),
    ("coptos", "Coptos, Égypte", 26.00, 32.82),
    ("akhmim", "Akhmîm, Égypte", 26.56, 31.75),
    ("esna", "Esna, Égypte", 25.29, 32.55),
    ("el-kab", "El-Kab, Égypte", 25.12, 32.80),
    ("gebelein", "Gébélein, Égypte", 25.49, 32.49),
    ("negadah", "Nagada, Égypte", 25.90, 32.72),
    ("nagada", "Nagada, Égypte", 25.90, 32.72),
    ("sais", "Saïs (Delta), Égypte", 30.96, 30.77),
    ("xois", "Xoïs (Delta), Égypte", 31.09, 30.95),
    ("basse egypte", "Basse-Égypte, Égypte", 30.75, 31.20),
    ("moyenne egypte", "Moyenne-Égypte, Égypte", 27.90, 30.85),
    ("haute egypte", "Haute-Égypte, Égypte", 25.80, 32.60),
    ("nubie", "Nubie (Soudan / Haute-Égypte)", 21.50, 31.20),
    ("egypte", "Égypte", 27.50, 31.20),

    # --- IRAK / MÉSOPOTAMIE ---
    ("babylone", "Babylone, Irak", 32.54, 44.42),
    ("girsu", "Girsu (Tello), Irak", 31.56, 46.18),
    ("tello", "Tello (Girsu), Irak", 31.56, 46.18),
    ("lagash", "Lagash, Irak", 31.41, 46.41),
    ("larsa", "Larsa, Irak", 31.29, 45.85),
    ("uruk", "Uruk, Irak", 31.32, 45.64),
    ("warka", "Uruk (Warka), Irak", 31.32, 45.64),
    ("ur", "Ur, Irak", 30.96, 46.10),
    ("our", "Ur, Irak", 30.96, 46.10),
    ("nippur", "Nippur, Irak", 32.13, 45.23),
    ("sippar", "Sippar, Irak", 33.06, 44.25),
    ("kish", "Kish, Irak", 32.54, 44.60),
    ("khorsabad", "Khorsabad, Irak", 36.51, 43.23),
    ("dur-sharrukin", "Khorsabad (Dur-Sharrukin), Irak", 36.51, 43.23),
    ("ninive", "Ninive (Mossoul), Irak", 36.36, 43.15),
    ("mossoul", "Mossoul, Irak", 36.34, 43.13),
    ("nimrud", "Nimrud, Irak", 36.10, 43.33),
    ("assur", "Assur, Irak", 35.46, 43.26),
    ("samarra", "Samarra, Irak", 34.20, 43.88),
    ("bagdad", "Bagdad, Irak", 33.31, 44.37),
    ("basra", "Bassorah, Irak", 30.51, 47.78),
    ("bassorah", "Bassorah, Irak", 30.51, 47.78),
    ("eshnunna", "Eshnunna, Irak", 33.49, 44.73),
    ("mesopotamie", "Mésopotamie, Irak", 33.00, 44.40),
    ("assyrie", "Assyrie, Irak", 36.20, 43.20),
    ("babylonie", "Babylonie, Irak", 32.40, 44.60),
    ("sumer", "Sumer, Irak", 31.40, 45.80),
    ("irak", "Irak", 33.30, 44.35),
    ("iraq", "Irak", 33.30, 44.35),

    # --- IRAN / PERSE ---
    ("suse", "Suse, Iran", 32.19, 48.24),
    ("tchoga zanbil", "Tchoga Zanbil (Élam), Iran", 32.01, 48.52),
    ("persepolis", "Persépolis, Iran", 29.93, 52.89),
    ("nichapour", "Nichapour, Iran", 36.21, 58.80),
    ("nishapur", "Nichapour, Iran", 36.21, 58.80),
    ("kashan", "Kashan, Iran", 33.98, 51.44),
    ("kachan", "Kashan, Iran", 33.98, 51.44),
    ("rayy", "Rayy (Téhéran), Iran", 35.59, 51.44),
    ("ispahan", "Ispahan, Iran", 32.65, 51.67),
    ("chiraz", "Chiraz, Iran", 29.59, 52.58),
    ("shiraz", "Chiraz, Iran", 29.59, 52.58),
    ("tabriz", "Tabriz, Iran", 38.08, 46.29),
    ("luristan", "Luristan, Iran", 33.50, 48.35),
    ("louristan", "Luristan, Iran", 33.50, 48.35),
    ("sialk", "Tepe Sialk, Iran", 33.97, 51.40),
    ("giyan", "Tepe Giyan, Iran", 34.18, 48.25),
    ("khorasan", "Khorasan, Iran", 36.20, 59.00),
    ("khorassan", "Khorasan, Iran", 36.20, 59.00),
    ("kerman", "Kerman, Iran", 30.28, 57.08),
    ("kirman", "Kerman, Iran", 30.28, 57.08),
    ("yazd", "Yazd, Iran", 31.90, 54.37),
    ("qazvin", "Qazvin, Iran", 36.27, 50.00),
    ("mashhad", "Machhad, Iran", 36.30, 59.60),
    ("gurgan", "Gorgan, Iran", 36.84, 54.44),
    ("gorgan", "Gorgan, Iran", 36.84, 54.44),
    ("sultanabad", "Sultanabad (Arak), Iran", 34.09, 49.69),
    ("saveh", "Saveh, Iran", 35.02, 50.36),
    ("amul", "Amol, Iran", 36.47, 52.35),
    ("elam", "Élam (Suse), Iran", 32.19, 48.24),
    ("iran", "Iran", 33.50, 52.00),
    ("perse", "Perse (Iran)", 32.60, 52.00),

    # --- SYRIE / LIBAN / LEVANT / JORDANIE / ARABIE ---
    ("mari", "Mari, Syrie", 34.55, 40.89),
    ("ugarit", "Ougarit (Ras Shamra), Syrie", 35.60, 35.78),
    ("ougarit", "Ougarit (Ras Shamra), Syrie", 35.60, 35.78),
    ("ras shamra", "Ougarit (Ras Shamra), Syrie", 35.60, 35.78),
    ("palmyre", "Palmyre, Syrie", 34.55, 38.27),
    ("damas", "Damas, Syrie", 33.51, 36.29),
    ("alep", "Alep, Syrie", 36.20, 37.16),
    ("raqqa", "Raqqa, Syrie", 35.95, 39.01),
    ("rakka", "Raqqa, Syrie", 35.95, 39.01),
    ("emar", "Emar (Meskéné), Syrie", 35.99, 38.11),
    ("meskene", "Emar (Meskéné), Syrie", 35.99, 38.11),
    ("ebla", "Ebla, Syrie", 35.80, 36.80),
    ("doura-europos", "Doura-Europos, Syrie", 34.75, 40.73),
    ("antioche", "Antioche, Turquie/Syrie", 36.20, 36.16),
    ("hama", "Hama, Syrie", 35.13, 36.75),
    ("arslan tash", "Arslan Tash, Syrie", 36.85, 38.40),
    ("til barsip", "Til Barsip, Syrie", 36.68, 38.12),
    ("byblos", "Byblos, Liban", 34.12, 35.65),
    ("sidon", "Sidon, Liban", 33.56, 35.37),
    ("saida", "Sidon, Liban", 33.56, 35.37),
    ("tyr", "Tyr, Liban", 33.27, 35.20),
    ("beyrouth", "Beyrouth, Liban", 33.89, 35.50),
    ("baalbek", "Baalbek, Liban", 34.01, 36.20),
    ("phenicie", "Phénicie (Liban)", 33.85, 35.55),
    ("liban", "Liban", 33.85, 35.85),
    ("jerusalem", "Jérusalem", 31.78, 35.22),
    ("dibon", "Dibon (Moab), Jordanie", 31.50, 35.78),
    ("petra", "Pétra, Jordanie", 30.33, 35.44),
    ("jordanie", "Jordanie", 31.50, 36.00),
    ("palestine", "Levant (Palestine)", 31.90, 35.20),
    ("syrie", "Syrie", 35.00, 38.00),
    ("levant", "Levant", 34.00, 36.00),
    ("yemen", "Yémen", 15.35, 44.20),
    ("saba", "Saba, Yémen", 15.42, 45.34),
    ("arabie", "Arabie", 23.80, 45.00),

    # --- MAGHREB / AFRIQUE DU NORD ---
    ("carthage", "Carthage, Tunisie", 36.85, 10.32),
    ("kairouan", "Kairouan, Tunisie", 35.68, 10.10),
    ("tunisie", "Tunisie", 35.80, 10.10),
    ("ifriqiya", "Ifriqiya (Tunisie)", 35.80, 10.10),
    ("fes", "Fès, Maroc", 34.03, -5.00),
    ("fez", "Fès, Maroc", 34.03, -5.00),
    ("marrakech", "Marrakech, Maroc", 31.63, -8.00),
    ("maroc", "Maroc", 33.50, -5.50),
    ("tlemcen", "Tlemcen, Algérie", 34.88, -1.32),
    ("algerie", "Algérie", 36.20, 3.00),
    ("cyrene", "Cyrène, Libye", 32.82, 21.86),
    ("cyrenaique", "Cyrénaïque, Libye", 32.60, 21.50),
    ("libye", "Libye", 32.50, 15.00),
    ("maghreb", "Maghreb", 34.50, -1.00),
    ("afrique du nord", "Afrique du Nord", 35.50, 8.00),
    ("ethiopie", "Éthiopie", 11.50, 38.50),

    # --- ASIE CENTRALE / INDE / ASIE DE L'EST ---
    ("bactriane", "Bactriane (Afghanistan / Asie centrale)", 36.75, 66.90),
    ("samarcande", "Samarcande, Ouzbékistan", 39.65, 66.96),
    ("boukhara", "Boukhara, Ouzbékistan", 39.77, 64.42),
    ("ouzbekistan", "Ouzbékistan", 40.00, 65.50),
    ("transoxiane", "Transoxiane (Asie centrale)", 39.80, 66.00),
    ("herat", "Hérat, Afghanistan", 34.35, 62.20),
    ("ghazni", "Ghazni, Afghanistan", 33.55, 68.42),
    ("afghanistan", "Afghanistan", 34.50, 66.50),
    ("asie centrale", "Asie centrale", 39.50, 66.50),
    ("deccan", "Deccan, Inde", 17.40, 78.48),
    ("delhi", "Delhi, Inde", 28.61, 77.21),
    ("agra", "Agra, Inde", 27.18, 78.01),
    ("cachemire", "Cachemire, Inde", 34.08, 74.80),
    ("rajasthan", "Rajasthan, Inde", 26.90, 75.80),
    ("empire moghol", "Inde moghole", 27.20, 78.00),
    ("inde", "Inde", 24.50, 77.50),
    ("jingdezhen", "Jingdezhen, Chine", 29.29, 117.20),
    ("chine", "Chine", 31.00, 114.00),
    ("arita", "Arita (Imari), Japon", 33.19, 129.88),
    ("imari", "Imari, Japon", 33.26, 129.88),
    ("japon", "Japon", 35.00, 135.75),

    # --- PAYS GÉNÉRAUX (fallback) ---
    ("france", "France", 47.00, 2.50),
    ("italie", "Italie", 43.20, 12.20),
    ("grece", "Grèce", 38.20, 23.00),
    ("allemagne", "Allemagne", 50.50, 10.40),
    ("espagne", "Espagne", 40.00, -3.70),
    ("portugal", "Portugal", 39.50, -8.00),
    ("angleterre", "Angleterre, Royaume-Uni", 52.00, -1.20),
    ("grande-bretagne", "Grande-Bretagne", 52.50, -1.50),
    ("royaume-uni", "Royaume-Uni", 52.50, -1.50),
    ("suisse", "Suisse", 46.80, 8.20),
    ("autriche", "Autriche", 47.60, 14.10),
    ("belgique", "Belgique", 50.80, 4.40),
    ("pologne", "Pologne", 52.00, 19.50),
    ("suede", "Suède", 59.33, 18.07),
    ("danemark", "Danemark", 55.68, 12.57),
    ("russie", "Russie", 56.00, 38.00),
]


def norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return s.lower().strip()


GAZ_COMPILED = [
    (re.compile(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])"), label, lat, lng)
    for k, label, lat, lng in GAZETTEER_LIST
]

BAD_TITLE_RE = re.compile(
    r"\b(tirage|moulage|copie|fac-?simile|reproduction|fragment|fragments|eclat|lame brute|tesson|brique|outil|silex|poids|etiquette|empreinte|moule|clou|pointe de fleche|perle isolee|debris)\b",
    re.I,
)
BAD_MAT_RE = re.compile(r"\b(platre|staff|resine|plastique|photographie)\b", re.I)
BAD_COPYRIGHT_RE = re.compile(r"\b(adagp|ayants droit|succession|droits reserves)\b", re.I)

SPOILER_ADJ_RE = re.compile(
    r"\b("
    r"egyptien(?:ne)?s?|grec(?:que)?s?|romain(?:e)?s?|etrusques?|attiques?|corinthien(?:ne)?s?|"
    r"persan(?:e)?s?|iranien(?:ne)?s?|assyrien(?:ne)?s?|babylonien(?:ne)?s?|mesopotamien(?:ne)?s?|"
    r"islamiques?|ottoman(?:e)?s?|byzantin(?:e)?s?|coptes?|syrien(?:ne)?s?|mamelouk(?:e)?s?|"
    r"chinois(?:e)?s?|japonais(?:e)?s?|indien(?:ne)?s?|espagnol(?:e)?s?|italien(?:ne)?s?|"
    r"francais(?:e)?s?|allemand(?:e)?s?|flamand(?:e)?s?|hollandais(?:e)?s?|anglais(?:e)?s?|"
    r"de paros|du pentelique|de carrare|de limoges|de sevres|de meissen|d'iznik|de kashan|de damas|"
    r"de chine|du japon|d'italie|de france|d'egypte|de grece|de venise|de florence|de paris|d'assouan"
    r")\b",
    re.I,
)


def pick_best_image(images):
    if not images:
        return None
    bad_types = (
        "dos", "verso", "revers", "arriere", "dessous", "socle", "base",
        "détail", "detail", "inscription", "radiographie", "infrarouge",
        "ultraviolet", "in situ", "signature", "marque",
    )
    good_types = ("face", "recto", "avant", "vue d'ensemble", "ensemble", "trois quarts")

    scored = []
    for idx, im in enumerate(images):
        url = im.get("urlImage") or ""
        if not url or not url.startswith("https://collections.louvre.fr/"):
            continue
        cr = im.get("copyright") or ""
        if BAD_COPYRIGHT_RE.search(norm(cr)):
            continue
        t = norm(im.get("type") or "")
        score = 0
        if idx == 0 or im.get("position") == 0:
            score += 5
        if any(g in t for g in good_types):
            score += 4
        if any(b in t for b in bad_types):
            score -= 8
        if "/large/" in url:
            score += 2
        # Prefer recent studio photos (2005+)
        m_yr = re.search(r"(20\d\d)", cr)
        if m_yr and int(m_yr.group(1)) >= 2005:
            score += 3
        scored.append((score, idx, im))

    if not scored:
        return None
    scored.sort(key=lambda x: (-x[0], x[1]))
    best = scored[0][2]
    cr_txt = (best.get("copyright") or "© Musée du Louvre").strip()
    m_yr = re.search(r"(20\d\d)", cr_txt)
    recent_photo = bool(m_yr and int(m_yr.group(1)) >= 2005) or ("grandpalaisrmn" in norm(cr_txt))
    return {
        "url": best["urlImage"],
        "credit": cr_txt,
        "recent": recent_photo,
    }


def parse_year(data):
    dcs = data.get("dateCreated") or []
    for dc in dcs:
        sy = dc.get("startYear")
        ey = dc.get("endYear")
        if sy is None or sy == "":
            continue
        try:
            sy_i = int(sy)
            ey_i = int(ey) if (ey is not None and ey != "") else sy_i
        except (ValueError, TypeError):
            continue
        if sy_i > 1905 or ey_i > 1915:
            return None
        if sy_i < -3500:
            return None
        if abs(ey_i - sy_i) > 350:
            return None
        mid = round((sy_i + ey_i) / 2)
        if mid == 0:
            mid = 1
        disp = (dc.get("text") or "").strip()
        if not disp:
            disp = f"{abs(mid)} av. J.-C." if mid < 0 else str(mid)
        return mid, sy_i, ey_i, disp
    return None


def clean_materials(raw: str) -> str:
    if not raw:
        return ""
    if BAD_MAT_RE.search(norm(raw)):
        return ""
    parts = []
    for line in re.split(r"[\r\n]+", raw):
        line = line.strip()
        if not line:
            continue
        if norm(line).startswith(("etat", "note", "commentaire")):
            continue
        line = re.sub(r"\([^)]*\)", "", line)
        line = re.sub(
            r"^(Matériau/Technique|Matériau|Technique|Couleur)\s*:\s*",
            lambda m: m.group(1) + " : ",
            line,
            flags=re.I,
        )
        line = re.sub(r"\s*=\s*[^,;]+", "", line)
        line = SPOILER_ADJ_RE.sub("", line)
        line = re.sub(r"\s{2,}", " ", line).strip(" ,;:-.")
        if re.match(r"^(Matériau/Technique|Matériau|Technique|Couleur)\s*:?$", line, re.I):
            continue
        if len(line) >= 3:
            parts.append(line)
    seen = set()
    uniq = []
    for p in parts:
        k = norm(p)
        if k not in seen:
            seen.add(k)
            uniq.append(p)
    out = " · ".join(uniq[:3])
    out = re.sub(r"\s+([,;.])", r"\1", out)
    out = re.sub(r"\s*:\s*", " : ", out)
    out = re.sub(
        r"^Matériau\s*:\s*([^·]+?)\s*·\s*Matériau/Technique\s*:\s*\1\b",
        r"Matériau/Technique : \1",
        out,
        flags=re.I,
    )
    out = re.sub(r"\s{2,}", " ", out).strip(" ·,;")
    if len(out) > 160:
        out = out[:157].rsplit(" ", 1)[0] + "…"
    return out


def match_gazetteer(text: str):
    n = norm(text)
    if not n or "inconnu" in n:
        return None
    for pat, label, lat, lng in GAZ_COMPILED:
        if pat.search(n):
            return label, lat, lng
    return None


def resolve_location(data, override=None):
    if override:
        return override
    for field in ("placeOfCreation", "placeOfDiscovery", "provenance"):
        val = data.get(field) or ""
        if val:
            m = match_gazetteer(val)
            if m:
                return m
    creators = data.get("creator") or []
    school_match = None
    for c in creators:
        lt = norm(c.get("linkType") or "")
        lbl = c.get("label") or ""
        if "ecole" in lt or "atelier" in lt:
            m = match_gazetteer(lbl)
            if m and not school_match:
                school_match = m
        for dt in (c.get("dates") or []):
            pl = dt.get("place") or ""
            m = match_gazetteer(pl)
            if m:
                return m
    if school_match:
        return school_match
    return None


def clean_creator(data) -> str:
    creators = data.get("creator") or []
    names = []
    for c in creators:
        lt = norm(c.get("linkType") or "")
        lbl = (c.get("label") or "").strip()
        if not lbl or "ecole" in lt:
            continue
        short = re.sub(r"\s*\([^)]*\)", "", lbl).strip()
        if short and short not in names:
            names.append(short)
    if names:
        return names[0]
    for c in creators:
        lt = norm(c.get("linkType") or "")
        lbl = (c.get("label") or "").strip()
        if "ecole" in lt and lbl:
            return f"École ({lbl})"
    return ""


def clean_title(data) -> str:
    t = (data.get("title") or "").strip()
    if not t:
        for dt in (data.get("denominationTitle") or []):
            if dt.get("value"):
                t = dt["value"].strip()
                break
    t = re.sub(r"\s+", " ", t)
    if t:
        t = t[0].upper() + t[1:]
    if len(t) > 110:
        t = t[:107].rsplit(" ", 1)[0] + "…"
    return t


def parse_artwork(data, override_loc=None, is_seed=False):
    if not data:
        return None
    loc = data.get("currentLocation") or ""
    is_exhibited = bool(loc) and ("non expose" not in norm(loc)) and ("depot" not in norm(loc)) and ("reserve" not in norm(loc))

    title = clean_title(data)
    if not title or len(title) < 3:
        return None
    if not is_seed and BAD_TITLE_RE.search(norm(title)):
        return None

    yr_info = parse_year(data)
    if not yr_info:
        return None
    mid_y, sy, ey, date_text = yr_info

    mat = clean_materials(data.get("materialsAndTechniques") or "")
    if not mat or len(mat) < 4:
        return None

    img = pick_best_image(data.get("image") or [])
    if not img:
        return None

    # Require either exhibited in Louvre gallery OR modern studio photograph
    if not is_seed and not is_exhibited and not img["recent"]:
        return None

    place = resolve_location(data, override=override_loc)
    if not place:
        return None
    place_label, lat, lng = place

    dept_full = data.get("collection") or ""
    dept = DEPT_SHORT.get(dept_full, dept_full.replace("Département des ", ""))
    room = (data.get("room") or "").strip()
    if not room and is_exhibited:
        room = loc.split(",")[0].strip()
    room = re.sub(r"\bAile\s+Aile\b", "Aile", room)

    if sy == ey:
        date_disp = f"{abs(sy)} av. J.-C." if sy < 0 else str(sy)
    else:
        if sy < 0 and ey < 0:
            date_disp = f"{abs(sy)}–{abs(ey)} av. J.-C."
        elif sy < 0 and ey >= 0:
            date_disp = f"{abs(sy)} av. J.-C. – {ey} ap. J.-C."
        else:
            date_disp = f"{sy}–{ey}"
    if date_text and norm(date_text) not in norm(date_disp) and len(date_text) <= 45:
        date_disp = f"{date_text} ({date_disp})"

    return {
        "id": data["arkId"],
        "t": title,
        "a": clean_creator(data),
        "dept": dept,
        "mat": mat,
        "p": place_label,
        "lat": round(lat, 3),
        "lng": round(lng, 3),
        "y": mid_y,
        "d": date_disp,
        "img": img["url"],
        "cr": img["credit"],
        "url": f"https://collections.louvre.fr/ark:/53355/{data['arkId']}",
        "rm": room[:80] if is_exhibited else "",
        "_ex": is_exhibited,
        "_seed": is_seed,
    }


def collect_sitemap_arks():
    """Download the key Louvre sitemaps once to get guaranteed-valid ARK IDs."""
    print(f"Fetching {len(SITEMAP_INDICES)} official Louvre sitemaps...")
    all_arks = set()
    for sm_i in SITEMAP_INDICES:
        txt = http_get_text(f"https://collections.louvre.fr/media/sitemap/sitemap{sm_i}.xml", timeout=25)
        if not txt:
            print(f"  sitemap{sm_i}: failed")
            continue
        found = re.findall(r"cl010(\d{6})", txt)
        for num_s in found:
            all_arks.add(int(num_s))
        print(f"  sitemap{sm_i}: +{len(found)} cl010 ARKs (unique={len(all_arks)})")
    return sorted(all_arks)


def stratified_interleave(artworks):
    """Order artworks so every consecutive block of 10 mixes masterpieces + all 8 departments."""
    rng = random.Random(20261219)
    buckets = defaultdict(list)
    for a in artworks:
        key = "_seeds" if a.get("_seed") else a["dept"]
        buckets[key].append(a)
    for lst in buckets.values():
        # Put exhibited works slightly ahead inside each shuffled bucket
        rng.shuffle(lst)

    keys = sorted(buckets.keys())
    ordered = []
    while any(buckets.values()):
        rng.shuffle(keys)
        for k in keys:
            if buckets[k]:
                ordered.append(buckets[k].pop())
    return ordered


def save_outputs(final_list):
    os.makedirs(OUT_DIR, exist_ok=True)
    json_path = os.path.join(OUT_DIR, "artworks.json")
    js_path = os.path.join(OUT_DIR, "artworks.js")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(final_list, f, ensure_ascii=False, indent=2)
    with open(js_path, "w", encoding="utf-8") as f:
        f.write("// Généré depuis https://collections.louvre.fr/ — NE PAS ÉDITER À LA MAIN\n")
        f.write("window.LOUVRE_ARTWORKS = ")
        json.dump(final_list, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    return json_path, js_path


def main():
    t0 = time.time()
    json_path = os.path.join(OUT_DIR, "artworks.json")

    # 0. Load already-verified artworks so we expand incrementally without re-fetching
    artworks = []
    seen_ids = set()
    place_counts = Counter()
    dept_counts = Counter()

    if os.path.exists(json_path):
        try:
            existing = json.load(open(json_path, encoding="utf-8"))
            for a in existing:
                if a.get("id") and a["id"] not in seen_ids:
                    seen_ids.add(a["id"])
                    a["_verified"] = True
                    artworks.append(a)
                    place_counts[a["p"]] += 1
                    dept_counts[a["dept"]] += 1
            print(f"Loaded {len(artworks)} already-verified artworks from existing artworks.json.")
        except Exception as e:
            print(f"Warning: could not load existing artworks.json: {e}")

    all_nums = collect_sitemap_arks()

    # 1. Fetch any missing iconic seed masterpieces
    print("\nFetching missing iconic seed masterpieces...")
    new_items = []
    for ark, pl, lat, lng in SEED_ARKS:
        if ark in seen_ids:
            continue
        d = fetch_json(ark)
        aw = parse_artwork(d, override_loc=(pl, lat, lng), is_seed=True)
        if aw and aw["id"] not in seen_ids:
            seen_ids.add(aw["id"])
            new_items.append(aw)
            place_counts[aw["p"]] += 1
            dept_counts[aw["dept"]] += 1
        else:
            print(f"  [skip seed] {ark} -> {d.get('title') if d else 'fetch failed'}")
    print(f"  Added {len(new_items)} new seed masterpieces.")

    # 2. Sample additional artworks across all 8 Louvre departments up to target
    rng = random.Random(20261220)
    for key, dept_sub, ranges, total_target in DEPT_CONFIGS:
        # Count how many we already have in this department
        cur_dept_count = sum(cnt for dname, cnt in dept_counts.items() if dept_sub.lower() in dname.lower())
        need = max(0, total_target - cur_dept_count)
        if need == 0:
            print(f"\n[{key}] already at {cur_dept_count} >= {total_target}, skipping.")
            continue

        cand_nums = [
            n for n in all_nums
            if any(lo <= n <= hi for lo, hi in ranges) and f"cl010{n:06d}" not in seen_ids
        ]
        rng.shuffle(cand_nums)
        max_try = min(len(cand_nums), max(need * 7, 160))
        cand_arks = [f"cl010{n:06d}" for n in cand_nums[:max_try]]
        print(f"\nSampling [{key}] (have={cur_dept_count}, need=+{need}, pool={len(cand_nums)}, max_try={max_try})...")

        collected = []
        batch_size = 20
        idx = 0
        while len(collected) < need and idx < len(cand_arks):
            batch = cand_arks[idx:idx + batch_size]
            idx += batch_size
            with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
                results = list(ex.map(fetch_json, batch))
            for d in results:
                if not d:
                    continue
                if dept_sub.lower() not in (d.get("collection") or "").lower():
                    continue
                if d["arkId"] in seen_ids:
                    continue
                aw = parse_artwork(d)
                if not aw:
                    continue
                cap = 55 if aw["p"] in ("Paris, France", "Rome, Italie", "Athènes, Grèce", "Thèbes (Louxor), Égypte") else 36
                if place_counts[aw["p"]] >= cap:
                    continue
                seen_ids.add(aw["id"])
                collected.append(aw)
                place_counts[aw["p"]] += 1
                dept_counts[aw["dept"]] += 1
                if len(collected) >= need:
                    break
        print(f"  [{key}] collected +{len(collected)} (scanned {idx}, total={cur_dept_count + len(collected)})")
        new_items.extend(collected)

    # 3. Politely verify EVERY NEW image URL returns HTTP 200 image/*
    print(f"\nPolitely verifying {len(new_items)} new image URLs...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        oks = list(ex.map(lambda a: head_ok(a["img"]), new_items))
    verified_new = [a for a, ok in zip(new_items, oks) if ok]
    print(f"  Verified {len(verified_new)} / {len(new_items)} new images.")

    all_verified = artworks + verified_new

    # 4. Stratify so every daily set of 10 has great variety across departments & regions
    final_list = stratified_interleave(all_verified)
    for a in final_list:
        a.pop("_ex", None)
        a.pop("_seed", None)
        a.pop("_verified", None)

    by_dept = Counter(a["dept"] for a in final_list)
    print("\n=== Dataset Summary ===")
    print(f"Total verified artworks: {len(final_list)} (+{len(verified_new)} new, in {time.time()-t0:.1f}s)")
    for dept, cnt in by_dept.most_common():
        print(f"  {cnt:4d}  {dept}")
    print(f"Unique places: {len(set(a['p'] for a in final_list))}")
    print("Top 12 places:", Counter(a["p"] for a in final_list).most_common(12))

    jp, jsp = save_outputs(final_list)
    print(f"\nSaved {jp} and {jsp} ({os.path.getsize(jsp)//1024} KB)")


if __name__ == "__main__":
    main()
