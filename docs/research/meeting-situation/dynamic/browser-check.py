from playwright.sync_api import sync_playwright
from pathlib import Path
root=Path(__file__).resolve().parent / 'screenshots'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True, args=['--no-sandbox'])
 for w,h in [(390,844),(1440,900)]:
  page=b.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
  errors=[]; page.on('pageerror',lambda e:errors.append(str(e)))
  page.goto('http://127.0.0.1:4180/',wait_until='networkidle')
  assert page.locator('#scenario option').count()==6
  assert page.locator('#step').inner_text()=='1 / 4'
  assert '未把握' in page.locator('#aiState').inner_text()
  page.locator('#next').click(); assert '予算案' in page.locator('#captions').inner_text()
  page.locator('#compare').click(); assert page.locator('.screen').count()==6
  page.screenshot(path=str(root/f'compare-{w}.png'),full_page=True)
  page.locator('#compare').click()
  page.select_option('#scenario','4');page.locator('#next').click();page.locator('#next').click()
  assert '誤認識' in page.locator('#aiState').inner_text()
  assert '空きは未確認' in page.locator('.camera-summary').inner_text()
  page.select_option('#ratio','4:3');page.select_option('#tile','320')
  box=page.locator('.camera-shell').bounding_box();board=page.locator('.camera-board').bounding_box()
  assert abs(box['width']/box['height']-16/9)<.03 and abs(board['width']/board['height']-4/3)<.03,(box,board)
  page.screenshot(path=str(root/f'camera-{w}.png'),full_page=True)
  page.select_option('#scenario','5');page.locator('#next').click();assert '欠損' in page.locator('#aiState').inner_text()
  page.locator('#prev').click();assert page.locator('#step').inner_text()=='1 / 3'
  page.select_option('#speed','4');page.locator('#play').click();page.wait_for_timeout(2300);assert page.locator('#step').inner_text()=='2 / 3';page.locator('#play').click();page.wait_for_timeout(2200);assert page.locator('#step').inner_text()=='2 / 3'
  page.locator('#reset').click();assert page.locator('#step').inner_text()=='1 / 3'
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow'
  assert not errors,errors
  print(w,h,'PASS')
  page.close()
 b.close()
