# 기능 중심 도시 개편 — 3D 에셋 조사 (2026-12-03)

> 범위: 에셋 조사와 디자인 방향 검토만. DevAtlas 코드는 수정하지 않았다.
> 미리보기 이미지는 각 제작자 사이트의 원본 이미지를 직접 링크한다(저장소에 복사하지 않음). 라이선스·버전 정보는 2026-12-03에 각 공식 페이지에서 확인했다.

## 결론 먼저

| | 조합 A — Kenney 통일 (추천) | 조합 B — KayKit 통일 | 조합 C — Quaternius + 보충 |
|---|---|---|---|
| 스타일 | 플랫 컬러, 깔끔한 장난감 블록 | 둥글고 통통한 "보드게임 말" | 디테일·질감이 더 있는 스타일라이즈드 |
| 육각 지형 | Hexagon Kit (이미 사용 중) | Medieval Hexagon Pack (200+) | 없음 — 현재 Kenney 지형 유지 필요 |
| 6개 지구 커버리지 | 거의 전부 (시청·연구소만 조립/개조) | 상업·기반·연구 양호, 산업·물류·항구 부족 | 상업·연구 양호, 항구·산업은 보충 필요 |
| 라이선스 | 전부 CC0 | 전부 CC0 (무료판 기준) | CC0 + 보충분 CC-BY 혼재 가능 |
| 머티리얼 | 키트별 colormap.png 1장 | 팩 전체 그라디언트 아틀라스 1장 (1024→128 축소 가능) | 팩별 텍스처 세트, 머티리얼 수 많음 |
| 모바일 성능 | 매우 좋음 | 가장 좋음 | 보통 (모듈 조립 시 드로우콜 증가) |
| 전환 비용 | 가장 낮음 — 이미 GLB 197개가 `public/models/kenney`에 있음 | 지형·건물 전면 교체 | 건물 프리팹을 Blender에서 직접 조립 |

**추천: 조합 A.** 지금 쓰는 Hexagon Kit와 같은 제작자·같은 팔레트 방식이라 섞어도 어긋나지 않고, 산업(Industrial 2.0·Factory Kit 3.0)과 항구(Watercraft·Pirate)까지 한 제작자로 채울 수 있는 유일한 조합이다. 키트마다 `colormap.png` 한 장을 공유하므로 **지구별 팔레트 재매핑**(도서관에서 이미 쓴 방식)으로 "이 지구는 무엇인가"를 색으로 바로 읽히게 만들기 쉽다.
조합 B는 성능·귀여움은 최고지만 건물 종 수가 적고(City Builder Bits 무료판 32종) 중세 톤 육각 지형이 도시 세계관과 충돌한다. 조합 C는 시각적 완성도가 가장 높지만 "과도하게 복잡한 모델 제외" 조건에 가장 가깝게 걸리고 조립 비용이 크다.

---

## 1. 라이선스 요약

| 제작자 | 라이선스 | 상업 이용·수정 | 배포물에 에셋 포함 | 출처 표기 | 주의 |
|---|---|---|---|---|---|
| Kenney | CC0 1.0 | 가능 | 가능 | 불필요 (권장 수준) | 없음. support 페이지: "Attribution is not required." |
| KayKit (Kay Lousberg) | CC0 1.0 (무료판, GitHub 저장소 LICENSE.txt 동봉) | 가능 | 가능 | 불필요 | 제작자 요청: 수정 없이 재판매하거나 자기 것으로 주장하지 말 것. Extra/Source 유료판은 따로 구매 |
| Quaternius | CC0 1.0 (무료 Standard 범위) | 가능 | 가능 | 불필요 | Pro/Source 티어(Patreon)는 별도. 무료판이 일부 모델만 포함하는 팩이 있음 |
| Poly Pizza | 모델마다 다름: CC0 또는 CC-BY 3.0 | 가능 | 가능 | **CC-BY는 필수** (작가명·출처·라이선스 링크) | 검색 결과에는 라이선스가 안 보임 → 모델 페이지마다 확인. "Poly by Google" 출신은 CC-BY |
| 제외 | Synty 등 유료 스토어 팩, 라이선스 표기 없는 itch.io 팩 | — | 대부분 원본 재배포 금지 | — | 오픈소스 배포 시 에셋 포함 불가하므로 후보에서 제외 |

CC0 에셋은 저장소에 그대로 커밋·배포해도 된다. 현행 `public/models/kenney/CREDITS.md` 형식(폴더·키트·출처·라이선스 확인일)을 KayKit/Quaternius에도 그대로 적용하면 된다. CC-BY 모델을 쓰면 CREDITS에 작가·원본 URL·CC-BY 3.0 링크를 반드시 남기고, 앱 안 "크레딧" 화면에도 표기하는 것이 안전하다.

---

## 2. 후보 에셋 상세

형식 표기: Kenney 키트는 다운로드 zip에 GLB/FBX/OBJ가 함께 들어 있다(DevAtlas가 이미 이 키트들의 GLB를 로드 중). KayKit·Quaternius는 공식 페이지에 glTF/FBX/OBJ(+ Quaternius는 Blend)로 표기 — GLB가 필요하면 `gltf-transform copy in.gltf out.glb` 한 줄로 변환.

### 2-1. Kenney

#### City Kit (Commercial) 2.1 — 상업 지구
![](https://kenney.nl/media/pages/assets/city-kit-commercial/f9afc81822-1747481468/preview.png)
- 링크: https://kenney.nl/assets/city-kit-commercial · 50개 · 2025-07-21 갱신 · CC0
- 포함: 저층 상가 `building-a~n`, 고층 `building-skyscraper-a~e`, 파라솔 등 소품
- 적합성: ★★★★★ 상업 지구(UI) 그대로. 쇼윈도·차양이 있어 "상점"으로 바로 읽힘. 크기 변형(저층→초고층)이 컴포넌트 크기·중요도 표현에 맞음
- 작업: 없음. 지붕 색을 지구 팔레트로 재매핑 정도

#### City Kit (Industrial) 2.0 — 산업·물류·기반 시설
![](https://kenney.nl/media/pages/assets/city-kit-industrial/aeeccdf3ee-1788171811/preview.png)
- 링크: https://kenney.nl/assets/city-kit-industrial · 40개 · 2026-08-31 갱신(2.0: 태양광·풍력 추가) · CC0
- 포함: 공장·창고 `building-a~l`, 굴뚝, 컨테이너, 급수탑, 풍차/풍력, 태양광 패널
- 적합성: ★★★★★ 산업 지구(공장)와 물류 지구(창고·컨테이너), 기반 시설(태양광·풍력=발전)까지 한 키트로 커버
- 작업: 없음

#### Factory Kit 3.0 (구 Conveyor Kit) — 산업 지구 디테일
![](https://kenney.nl/media/pages/assets/factory-kit/f882243835-1777639585/preview.png)
- 링크: https://kenney.nl/assets/conveyor-kit · 140개 · 애니메이션 포함 · 2026-05-01 갱신 · CC0
- 포함: 컨베이어 벨트, 기계 설비, 로봇 팔, 상자·스캐너
- 적합성: ★★★★☆ "기계 설비가 있는 건물"을 공장 마당 소품으로 표현. 서비스 함수 호출이 많을수록 컨베이어가 움직이는 식의 연출 가능
- 작업: 건물 키트 대비 스케일이 커서(실내용) 0.3~0.5배 축소 필요

#### City Kit (Suburban) 2.0 · City Kit (Roads) 2.2 — 공통 환경
![](https://kenney.nl/media/pages/assets/city-kit-roads/8570bf4a2f-1787042771/preview.png)
- Suburban: https://kenney.nl/assets/city-kit-suburban · 40개 · 주택 `building-type-a~u`, 울타리, 나무, 화분, 돌길 · CC0
- Roads: https://kenney.nl/assets/city-kit-roads · 90개 · 2026-10-10 갱신 · 도로·교차로·고속도로·가로등·신호등·표지판·공사 펜스 · CC0
- 적합성: ★★★★☆ 도로·보행로·가로등·조경. 단, Roads는 **사각 그리드**용이라 육각 타일 위에서는 지구 내부(사각 블록)에만 쓰고 지구 사이는 현행 절차적 도로 유지
- 작업: 육각 셀 안에 사각 블록을 넣는 레이아웃 규칙 필요(아래 4절)

#### Hexagon Kit 2.0 — 지형 + 중앙정부 후보 (사용 중)
![](https://kenney.nl/media/pages/assets/hexagon-kit/cfcf478d4f-1706007664/preview.png)
- 링크: https://kenney.nl/assets/hexagon-kit · 70개 · CC0
- 포함: 지형 타일 15종, `building-castle/market/port/dock/mill/mine/smelter/tower…`, `unit-ship`
- 적합성: ★★★★★ 지형 기반. 건물 타일은 중세풍이라 도시 지구에는 쓰지 않고, `building-port`/`building-dock`을 항구 기초로 유지
- 작업: 없음

#### Watercraft Kit 2.1 · Pirate Kit — 항구·선박 (사용 중)
![](https://kenney.nl/media/pages/assets/watercraft-kit/0a7953e9b7-1713354133/preview.png)
- Watercraft: https://kenney.nl/assets/watercraft-kit · 45개 · 화물선 `ship-cargo-a~c`, 예인선, 어선, 부표, 컨테이너 더미 · CC0
- Pirate: https://kenney.nl/assets/pirate-kit · 부두 플랫폼 `structure-platform-dock(-small)`, 감시탑, 상자·통 · CC0
- 적합성: ★★★★☆ 소형 운송선 + 선착장. 로봇 승하선용 경사로(램프)는 없음 → 부두 플랫폼 + Roads 경사 조각 조합 또는 Blender에서 램프 1개 제작
- 작업: 해적 키트 소품은 목재 톤이 강함 → 콘크리트·철재 색으로 재매핑

#### Space Kit — 데이터센터·연구소·통신 시설 재료 (일부 사용 중)
![](https://kenney.nl/media/pages/assets/space-kit/36a64be063-1677698965/preview.png)
- 링크: https://kenney.nl/assets/space-kit · 150개 · CC0
- 포함: 유리 돔 `hangar_roundGlass`, 격납고, 위성 안테나 `satelliteDish_large`, 발전기, 무선 중계기, 통로, 트러스, 로버
- 적합성: ★★★★☆ **연구 지구**(유리 돔 + 안테나 = 연구소), **기반 시설**(안테나 = 통신, 발전기 = 발전소), **데이터센터**(통로·기계 모듈을 늘어놓은 저층 랙 건물)
- 작업: 금속 재질이 환경맵 없으면 검게 보임 → 이미 정거장에서 한 비금속 팔레트 교체 그대로 적용

#### Modular Buildings 2.1 · Building Kit — 시청·특수 건물 조립용
![](https://kenney.nl/media/pages/assets/modular-buildings/112b9282f1-1707397420/preview.png)
- Modular Buildings: https://kenney.nl/assets/modular-buildings · 100개 · CC0
- Building Kit: https://kenney.nl/assets/building-kit · 80개 · 벽·창·지붕·기둥 · CC0
- 적합성: ★★★☆☆ Kenney에 "시청"이 단일 모델로 없으므로 기둥·계단·돔으로 시청을 **Blender에서 1회 조립** 후 GLB 1개로 굽는 재료
- 작업: 조립·병합 필요(1~2시간 규모)

#### Mini Characters 2.0 — 작업 로봇 대안
![](https://kenney.nl/media/pages/assets/mini-characters/357d1a9452-1794046878/preview.png)
- 링크: https://kenney.nl/assets/mini-characters · 40개 · 애니메이션 · 2026-11-07 갱신 · CC0
- 적합성: ★★☆☆☆ 사람 캐릭터라 "로봇"으로는 부족. 로봇은 Quaternius LowPoly Robot(아래) 권장
- Nature Kit(https://kenney.nl/assets/nature-kit, 330개): 나무·바위·꽃. 기존 기록대로 침엽수 비율 문제 → 활엽수·수풀 위주로 사용

### 2-2. KayKit (Kay Lousberg)

#### City Builder Bits
![](https://img.itch.zone/aW1hZ2UvMjE4OTQ4My8xMjk1NzMwNy5wbmc=/original/oNg4ek.png)
- 링크: https://kaylousberg.itch.io/city-builder-bits · GitHub: https://github.com/KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0 · Poly Pizza: https://poly.pizza/bundle/City-Builder-Bits-1wLdnIddSx
- 무료판 32+종: 건물 A~, 도로·보도, 경찰차·택시, 신호등, 가로등, 소화전, 급수탑, 벤치, 쓰레기통. Extra($3.95~): 공원 16+종(분수·길·나무)
- 형식: OBJ/FBX/glTF · 텍스처: 그라디언트 아틀라스 1장(1024², 128²까지 축소 가능) · CC0
- 적합성: ★★★☆☆ 귀엽고 매우 가볍지만 건물 종이 적어 6개 지구 구분에는 부족
- 작업: GLB 변환. Kenney와 섞으면 둥근 모서리·채도 차이가 눈에 띔(혼용 비권장)

#### Medieval Hexagon Pack
![](https://img.itch.zone/aW1nLzE1OTAzNjg1LnBuZw==/original/9RR%2FOi.png)
- 링크: https://kaylousberg.itch.io/kaykit-medieval-hexagon · 무료 200+종 · CC0
- 포함: 도로·강·해안·바다 육각 타일, 대장간·제재소·교회·주점·시장·풍차·수차·광산·막사 등, 나무·바위·산·구름
- 적합성: ★★★☆☆ 육각 지형 품질은 최고(도로·강·해안 연결 타일이 있음). 건물은 중세라 도시 지구에는 부적합 → 조합 B의 지형용
- 작업: 타일 크기를 현행 그리드(폭 1)에 맞게 스케일 조정

#### Space Base Bits
![](https://img.itch.zone/aW1hZ2UvMjIwOTA3MS8xMzA2MzI4My5wbmc=/original/IKM9EU.png)
- 링크: https://kaylousberg.itch.io/space-base-bits · 무료 48+종 · CC0
- 포함: 모듈형 기지 건물, 차량, 바위, 소품
- 적합성: ★★★★☆ (조합 B 내) 연구소·데이터센터·통신·발전 시설로 재해석 가능

#### Prototype Bits
![](https://img.itch.zone/aW1nLzEzNDA4ODAxLnBuZw==/original/ZPqMMN.png)
- 링크: https://kaylousberg.itch.io/prototype-bits · 무료 64+종 · CC0
- 포함: 블록·계단·문·플랫폼·과녁·소형 캐릭터
- 적합성: ★★☆☆☆ 표지판·마커·작업 로봇 대용(캐릭터를 로봇처럼 재채색)

### 2-3. Quaternius

#### Downtown City MegaKit (2026-05)
![](https://quaternius.com/assets/images/fullres/downtowncitymegakit.jpg)
- 링크: https://quaternius.com/packs/downtowncitymegakit.html · 315개(무료판은 일부) · FBX/glTF/Blend · CC0
- 포함: 보스턴/뉴욕풍 모듈형 건물·거리 조각 + 예시 건물 7동
- 적합성: ★★☆☆☆ 품질은 높지만 사실적 도심 톤 → "아기자기" 조건과 거리 있음. 모듈 조립 필요
- 작업: Blender에서 건물 프리팹 조립·병합, 텍스처 세트 정리

#### Modular Sci-Fi Megakit + Sci-Fi Essentials Kit
![](https://quaternius.com/assets/images/fullres/scifiessentialskit.jpg)
- Megakit: https://quaternius.com/packs/modularscifimegakit.html · 277개 · FBX/OBJ/glTF/Blend · CC0
- Essentials: https://quaternius.com/packs/scifiessentialskit.html · 65개 · **애니메이션 로봇**·화면·상자 · CC0
- 적합성: ★★★☆☆ 실내형 모듈이라 도시 건물로는 부적합. Essentials의 로봇은 작업 로봇 후보

#### LowPoly Robot · Ultimate Spaceships (일부 사용 중)
![](https://quaternius.com/assets/images/fullres/ultimatespaceships.jpg)
- LowPoly Robot: https://quaternius.itch.io/lowpoly-robot · 애니메이션 14종 · CC0 → **어느 조합이든 작업 로봇으로 추천**
- Ultimate Spaceships: https://quaternius.com/packs/ultimatespaceships.html · 10기 × 5색 · CC0 (현재 셔틀에 사용)

#### Stylized Nature MegaKit
![](https://quaternius.com/assets/images/fullres/stylizednaturemegakit.jpg)
- 링크: https://quaternius.com/packs/stylizednaturemegakit.html · 116개(나무 40·식물 35·바위 27) · CC0
- 적합성: ★★★☆☆ 공원·조경. Kenney Nature Kit보다 둥글고 볼륨감 있어 공원 지구 포인트로 가능

### 2-4. Poly Pizza 개별 모델 (빈 칸 보충용)

라이선스가 모델마다 달라 **모델 페이지에서 확인한 것만** 표기한다. 다운로드는 glTF(GLB 아님).

| 모델 | 작가 | 라이선스 | 용도 |
|---|---|---|---|
| [Factory](https://poly.pizza/m/5nv98CqGjqR) | Robert Schlyter | CC-BY 3.0 (확인) | 산업 지구 랜드마크 |
| [Factory](https://poly.pizza/m/3mmIBtmmkkW) | Poly by Google | CC-BY 3.0 (확인) | 산업 지구 랜드마크 |
| [Structure](https://poly.pizza/m/ilWoURnbZW) | Quaternius | CC0 (확인) | 기반 시설 |
| [Docks](https://poly.pizza/m/F7twMHWPXY) · [Shipping Port](https://poly.pizza/m/mJXJPCIkbM) | Quaternius | 미확인(Quaternius라 CC0일 가능성 높음) | 항구 — 사용 전 모델 페이지 확인 |
| [Power plant, level 2](https://poly.pizza/m/0Ipa29gN-iV) | Kenny Deriemaeker | 미확인 | 발전소 — 확인 전 사용 금지 |

연구소·실험실은 건물 외형 모델을 찾지 못했다(검색 결과가 실험 장비 위주). → Space Kit 돔 조합으로 직접 구성하는 편이 낫다.

---

## 3. 지구 → 에셋 매핑 (조합별)

| 지구 (코드 의미) | 조합 A — Kenney | 조합 B — KayKit | 조합 C — Quaternius 계열 |
|---|---|---|---|
| 중앙정부 (엔트리·실행 제어) | Building Kit/Modular로 돔 시청 조립 + Castle Kit 깃발·탑 | Medieval Hexagon 성/시청 + Space Base 안테나 | Downtown 예시 건물 개조 |
| 항구 (로봇 도착) | Hexagon `building-port` + Pirate 부두 + Watercraft 화물선·예인선 | Medieval Hexagon 해안·부두 (화물선 없음 → Kenney 선박 차용 시 톤 차이) | Poly Pizza Docks/Shipping Port(확인 필요) |
| 상업 (UI) | City Kit Commercial | City Builder Bits | Downtown City MegaKit |
| 산업 (서비스·핵심 로직) | City Kit Industrial + Factory Kit | 부족 (City Builder Bits 급수탑 정도) | Poly Pizza Factory(CC-BY) |
| 물류 (데이터·저장소) | Industrial 창고 + Watercraft 컨테이너, 데이터센터는 Space Kit 모듈 | Space Base 모듈 | Sci-Fi Megakit 모듈 |
| 연구 (테스트·검증) | Space Kit 유리 돔 + 안테나 | Space Base 돔 | Sci-Fi Megakit |
| 기반 (설정·유틸) | Industrial 태양광·풍력·급수탑 + Space Kit 발전기·안테나 + Roads 가로등 | Space Base 발전·통신 | Poly Pizza Structure |
| 공통 환경 | Roads + Suburban 조경 + Nature Kit | City Builder Bits 도로·가로등 + Extra 공원 | Stylized Nature MegaKit |
| 작업 로봇 | Quaternius LowPoly Robot | Prototype Bits 캐릭터 재채색 | Sci-Fi Essentials 로봇 |
| 빈 칸 | 시청 1동 조립, 로봇 램프 1개 | 산업·물류·항구 선박 | 항구·산업, 지형 전체 |

---

## 4. "외형으로 역할이 읽히는" 디자인 규칙 제안 (조합 A 기준)

모델만 바꿔서는 역할이 읽히지 않는다. 아래 세 가지를 겹쳐 쓴다.

1. **실루엣**: 지구마다 쿼터뷰에서 겹치지 않는 형태 하나를 고정
   - 정부 = 돔 + 깃발 / 상업 = 차양·쇼윈도가 있는 계단형 높이 / 산업 = 굴뚝·톱니 지붕 / 물류 = 넓고 낮은 박스 + 컨테이너 더미 / 연구 = 유리 돔 / 기반 = 안테나·풍력 날개·태양광 판
2. **색**: 키트가 `colormap.png` 한 장을 공유하므로 로드 시 지구별 팔레트로 재매핑 (상업 = 따뜻한 코랄, 산업 = 주황·회색, 물류 = 갈색·청록, 연구 = 흰색·하늘색, 기반 = 노랑·회청, 정부 = 흰 석조 + 금색). 지붕만 지구 색, 벽은 공통 색으로 두면 세계관 통일이 유지됨
3. **크기·변형**: 파일 수/라인 수 → 건물 등급(저층·중층·고층), 같은 등급 안에서 `building-a~n` 변형을 경로 해시로 고정 선택 → 같은 폴더는 항상 같은 건물

육각 결합: 지구 1개 = 육각 셀 묶음. 셀 하나에 사각 Roads 블록을 넣지 말고, **셀 중심에 건물 1~3동 + 셀 가장자리에 가로등·나무**를 두는 "육각 받침 위 미니어처" 방식이 Hexagon Kit 원작 스타일과 맞는다. 지구 사이 도로는 지금처럼 절차적으로.

---

## 5. 최적화 체크리스트 (모든 조합 공통)

- 키트별 GLB를 `gltf-transform`으로 `dedup → weld → simplify(필요시) → quantize` 후 한 키트당 1개 GLB로 묶기(현행 개별 GLB 197개 → 로드 요청 수 감소)
- 텍스처: Kenney colormap은 이미 작음. KayKit 아틀라스는 128²로 축소 가능
- 렌더: 현행 `GlbInstancer`(에셋·부품별 InstancedMesh) 그대로 사용 가능. 지구 색 재매핑을 텍스처 교체 대신 인스턴스 색(`instanceColor`)이나 팔레트 텍스처 복제로 처리하면 드로우콜 유지
- 모바일: 그림자는 정적 베이크 또는 블롭 그림자, LOD는 원거리에서 건물 → 박스 1개

## 6. 다음 단계 제안

1. 조합 A로 확정하면: Factory Kit·Roads·Space Kit 추가 모델 선별 → 지구별 실루엣·팔레트 시안 1장(정적 렌더)
2. 시청 1동·로봇 램프 1개 Blender 조립
3. Quaternius LowPoly Robot을 작업 로봇으로 교체 검토

## 출처

- Kenney 각 키트 페이지(위 링크), https://kenney.nl/support
- KayKit: https://kaylousberg.itch.io/city-builder-bits, https://kaylousberg.itch.io/kaykit-medieval-hexagon, https://kaylousberg.itch.io/space-base-bits, https://kaylousberg.itch.io/prototype-bits, https://github.com/KayKit-Game-Assets
- Quaternius: 위 팩 페이지, https://quaternius.itch.io/lowpoly-robot
- Poly Pizza: 위 모델 페이지
- 확인하지 못한 것: itch.io 무료 도시 태그 목록·OpenGameArt 검색(사이트가 자동 조회 차단), Quaternius 팩 전체 색인(404), KayKit City Builder Bits 개별 파일명, Poly Pizza 일부 모델 라이선스
