/* Task 543 — the tester's built-in sample streams as a STATIC table. Produced by
   the removed chip formatter engine (formatter-engine.js + formatter-data.js,
   'Detailed' preset over its own samples) the moment before deletion — the
   rendered text was a frozen constant for every user (chip:fmt had no setter in
   this addon), so the tester's Sample streams source renders byte-identically
   with zero engine dependency. */
  var SAMPLE_STREAMS = [
    { label: "Movie 4K", addon: "Torrentio", name: "⚡ Torrentio [RD]\n2160p", desc: "🎬 Dune Part Two (2024)\n🎥 BluRay REMUX 🎞️ HEVC 📺 DV | HDR10 \n🎧 TrueHD | Atmos 🔊 7.1\n📦 62.4 GB 👥 142 🔍 Knaben\n🌎 🇬🇧  📝 🇬🇧 🇫🇷\n🏷️ FraMeSToR", playableDefault: true },
    { label: "Series 1080p", addon: "Comet", name: "⚡ Comet [TB]\n1080p", desc: "🎬 The Bear (2022) S03E05\n🎥 WEB-DL 🎞️ AVC \n🎧 DD+ 🔊 5.1\n📦 2.1 GB 👥 56 🔍 EZTV\n🌎 🇬🇧 🇫🇷 🇪🇸  📝 🇬🇧\n🏷️ NTb", playableDefault: true },
    { label: "Anime BD", addon: "Nyaa", name: "⚡ Nyaa [AD]\n1080p", desc: "🎬 Frieren S01E12\n🎥 BluRay 🎞️ HEVC 📺 10bit \n🎧 FLAC 🔊 2.0\n📦 9.8 GB 👥 31 🔍 Nyaa\n🌎 🇯🇵 🇬🇧  📝 🇬🇧\n🏷️ Group", playableDefault: true },
    { label: "Uncached 720p", addon: "Torrentio", name: "⏳ Torrentio [RD]\n720p", desc: "🎬 Old Movie (1998)\n🎥 BluRay 🎞️ AVC \n🎧 AAC 🔊 2.0\n📦 1.4 GB 👥 8 🔍 ThePirateBay\n🌎 🇬🇧\n🏷️ GRP\nℹ️ Download required", playableDefault: false },
    { label: "Sparse", addon: "Some Addon", name: "🕵️  Some Addon", desc: "", playableDefault: true },
    { label: "4K WEB-DL", addon: "Comet", name: "⚡ Comet [TB]\n2160p", desc: "🎬 Dune Part Two (2024)\n🎥 WEB-DL 🎞️ HEVC 📺 HDR10+ \n🎧 DD+ | Atmos 🔊 5.1\n📦 24.5 GB 👥 80 🔍 Jackett\n🌎 🇬🇧\n🏷️ FLUX", playableDefault: true },
    { label: "1080p BluRay", addon: "MediaFusion", name: "⚡ MediaFusion [RD]\n1080p", desc: "🎬 Dune Part Two (2024)\n🎥 BluRay 🎞️ AVC \n🎧 DTS-HD MA 🔊 5.1\n📦 14 GB 👥 210 🔍 ThePirateBay\n🌎 🇬🇧\n🏷️ HiFi", playableDefault: true },
    { label: "CAM rip", addon: "Torrentio", name: "⚡ Torrentio [RD]\n1080p", desc: "🎬 Dune Part Two (2024)\n🎥 CAM 🎞️ AVC \n🎧 AAC 🔊 2.0\n📦 2.2 GB 👥 400 🔍 ThePirateBay\n🌎 🇬🇧\n🏷️ GRP", playableDefault: true },
  ];
