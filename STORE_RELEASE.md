# 스토어 제출용 정책 링크

| 스토어 입력란 | 공개 주소 |
| --- | --- |
| App Store Connect · 개인정보처리방침 URL | https://someonesaid.ildango.chatgpt.site/privacy |
| App Store Connect · 지원 URL | https://someonesaid.ildango.chatgpt.site/support |
| Google Play · 개인정보처리방침 URL | https://someonesaid.ildango.chatgpt.site/privacy |
| Google Play · 계정 삭제 URL | https://someonesaid.ildango.chatgpt.site/delete-account |
| 커뮤니티 이용약관 및 운영정책 | https://someonesaid.ildango.chatgpt.site/terms |

운영자와 공개 지원 문의처는 일단고월드, planndoit@gmail.com입니다.

## 개인정보 공개 항목 확인

- 계정 및 커뮤니티 서버는 로그인 아이디, 닉네임, 비밀번호 해시, 세션, 게시물과 댓글, 반응, 신고, 차단 및 운영정책 동의 기록을 처리합니다.
- 기상 기록, 목표, 할 일, 알림 설정과 개인 배경은 기기에서 관리합니다. 백업을 내보낼 때는 사용자가 저장 위치를 선택합니다.
- 날씨 조회에는 선택 지역의 대표 좌표를 사용합니다. 스토어의 개인정보 및 데이터 보안 양식을 확정하기 전에 운영 인프라와 날씨 제공자의 요청 로그·보관 정책, 출시 빌드에 포함된 SDK를 확인합니다.

## 심사 계정으로 보여줄 동작

1. 새 계정은 회원가입에서 운영정책에 한 번 동의합니다. 동의 기록이 없는 기존 계정은 다음 접속에서 한 번 확인할 수 있습니다. 동의한 계정은 문장과 댓글을 바로 작성할 수 있습니다.
2. 타인의 문장 또는 댓글의 더보기에서 신고하거나 사용자를 차단합니다. 앱의 내 정보에서 차단을 해제할 수 있습니다.
3. 운영자는 관리자 대시보드의 신고 내역을 확인하고 문장과 댓글을 숨길 수 있습니다.
4. 앱의 내 정보에서 계정을 삭제할 수 있습니다. 앱에 로그인하지 않은 상태에서도 공개 계정 삭제 페이지에서 해당 계정의 아이디와 비밀번호로 삭제할 수 있습니다. 심사 중 삭제를 확인할 때는 별도로 만든 테스트 계정을 사용합니다.

## Scenic background pack

Create a non-consumable In-App Purchase in App Store Connect for `com.ildangoworld.haru` and a one-time **Buy** product in Play Console for `app.haru.quote`. Use the product ID `scenic_background_pack` on both stores and set the Korean storefront price to ₩4,900. Use the Korean display name `자연 배경 팩` and description `아침 산, 저녁 숲, 푸른 바다와 내 사진 배경을 사용하고 문장 이미지를 횟수 제한 없이 만들고, 지난 주 타임라인을 사진으로 저장하고, 할 일을 10개 넘게 등록할 수 있어요.` Publish the Play purchase option and submit the Apple product with a build supporting it. The in-app price comes from the active storefront.

Install store-distributed sandbox builds on both platforms. From the background picker, verify the three included backgrounds and personal photo slots unlock together after a completed purchase, stay locked when cancelled or pending, and are restored with the same store account after a reinstall. Verify a refund revokes the pack after the store is queried again. Verify that a new installation starts with blue sea for seven days, a device using blue sea switches to sage at expiry, and a device using a free background keeps that selection, and any previously stored photos stay available after purchase or restore. Existing clients without the store bridge keep their previous background picker until updated.

### Google Play closed-test 15-day pass

In Play Console, configure a separate one-time product, `scenic_background_pack_test_15d`, with a 15-day rental option and no promotional offer. Confirm Play Console allows 15 days (P15D) before activating the offer. If unavailable, stop before publishing so the Play offer and the app duration do not diverge. Set its test price before activation. Use Play license testers to verify the purchase and restoration without a real charge. Build the closed-track bundle with `./android/gradlew -p android :app:bundleRelease -PharuClosedTestPass=true -PharuVersionCode=<unused-code>` and sign it with the upload key. The flag is off by default. Build the production bundle without the flag and deactivate the test product when the test ends. The test pass is separate from permanent ownership, and the app caps it at 15 days from purchase.
