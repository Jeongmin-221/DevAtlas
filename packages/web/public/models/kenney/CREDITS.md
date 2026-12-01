# 3D 에셋 출처 및 라이선스

모든 에셋은 Kenney(www.kenney.nl)가 제작했으며 **Creative Commons CC0 1.0 (퍼블릭 도메인)** 으로 배포됩니다.
상업적 사용·수정·재배포가 가능하며 출처 표기는 필수가 아닙니다(감사의 의미로 기록).
라이선스 확인일: 2026-11-27 (각 키트 페이지에 "Creative Commons CC0" 표기 확인).

| 폴더 | 키트 | 출처 | 라이선스 |
|---|---|---|---|
| `commercial/` | City Kit (Commercial) 2.1 | https://kenney.nl/assets/city-kit-commercial | CC0 (`LICENSE.txt` 동봉) |
| `suburban/` | City Kit (Suburban) | https://kenney.nl/assets/city-kit-suburban | CC0 |
| `industrial/` | City Kit (Industrial) | https://kenney.nl/assets/city-kit-industrial | CC0 |
| `nature/` | Nature Kit | https://kenney.nl/assets/nature-kit | CC0 |
| `furniture/` | Furniture Kit 2.0 | https://kenney.nl/assets/furniture-kit | CC0 (`LICENSE.txt` 동봉) |
| `building/` | Building Kit | https://kenney.nl/assets/building-kit | CC0 (`LICENSE.txt` 동봉) |

CC0 원문: http://creativecommons.org/publicdomain/zero/1.0/

## 사용 방식
- 건물(코드 파일)·배경 주택·상가·소품: GLB를 `GlbInstancer`로 에셋 종류별 `InstancedMesh`로 변환해 렌더링.
- 지형·숲·바위·철도·역·공항·도서관·교통수단은 직접 제작한 절차적 로우폴리 모델(외부 에셋 아님).
- Nature Kit의 나무 GLB는 비율이 도시 스케일과 맞지 않아(가늘고 긴 침엽수) 현재 렌더링에 사용하지 않음.

## 3D 지식 도서관 (v3.1, 2026-11-28)
- `furniture/`: 책장(bookcaseClosedWide·bookcaseOpen·bookcaseOpenLow), 책 더미, 책상·의자, 테이블, 조명(스탠드·테이블·벽등), 화분, 계단, 러그, 라운지 소파, 노트북·모니터, 쿠션 벤치, 보관 상자 등 28종.
  재질 이름(wood·metal·lamp·plant·carpet 등)을 기준으로 도서관 팔레트로 재채색하고, 반복 배치는 에셋·재질별 `InstancedMesh`로 묶는다.
- `building/`: 창문 벽(아치형·사각) 2종 + 공용 팔레트 텍스처 `Textures/colormap.png`.
  팔레트 텍스처는 로드 시 따뜻한 사암 톤으로 색 재매핑, 노드 `(%ignore)`(편집용 보조 큐브)는 렌더링하지 않는다.
- 실제 지식 자료 1건 = 책 1권(직접 만든 인스턴스 책 모형). 분류별 구획의 실제 책장 선반 높이에 꽂힌다.
- Nature Kit 나무(`tree_oak`·`tree_detailed`·`tree_pineRoundA`)를 도서관 정원에 사용(도서관 스케일에서는 비율 문제가 없음).

## 작업 정거장 (2026-12-01)
- `space/`: Space Kit 2.0 (https://kenney.nl/assets/space-kit, CC0, `LICENSE.txt` 동봉) 중 9종 — 갑판(platform_large), 관제 돔(hangar_roundGlass), 격납고(hangar_smallA), 안테나(satelliteDish_large), 발전기(machine_generatorLarge), 무선 중계기(machine_wireless), 통로(corridor_window·corridor_end), 트러스(structure_detailed).
  금속 재질(환경맵 없는 우주에서 검게 보임)을 이름 기준으로 밝은 비금속 팔레트로 교체하고, 내보내기 시 붙은 노드 오프셋 (2, 0, 1.5)은 로드할 때 원점으로 되돌린다.
  정거장 아래 선체·궤도 링·표지등은 직접 만든 절차적 모델.
- 작업 셔틀 기체는 Quaternius Spaceships Pack(CC0) — `../quaternius/spaceships/` 참고.

## 3D 테이블 세계지도 (2026-12-02)
라이선스 확인일: 2026-12-02 (각 키트 페이지 "CC0 License" 표기 및 동봉 `LICENSE.txt`).

| 폴더 | 키트 | 출처 | 사용 |
|---|---|---|---|
| `hexagon/` | Hexagon Kit 2.0 | https://kenney.nl/assets/hexagon-kit | 대륙 지형 타일(풀·숲·언덕·모래·돌산·물), 도시 건물(마을·시장·성·항구 등), 다리 |
| `pirate/` | Pirate Kit 2.1 | https://kenney.nl/assets/pirate-kit | 범선, 부두, 망루, 야자수, 바위, 깃발, 화물 소품 |
| `watercraft/` | Watercraft Kit 2.1 | https://kenney.nl/assets/watercraft-kit | 화물선·예인선·돛단배·부표(무역로 위 작업 선박) |
| `castle/` | Castle Kit 2.0 | https://kenney.nl/assets/castle-kit | 본부(작업공간) 육각 탑·성벽·깃발 |
| `cartography/` | Cartography Pack (2D) | https://kenney.nl/assets/cartography-pack | 나침반·깃발·등대 아이콘(지도 UI) |

각 GLB는 같은 폴더의 `Textures/colormap.png`(키트 공용 팔레트 텍스처)를 참조한다.
